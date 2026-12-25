import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
type Asked = { path: string; key: string | undefined }

const asked: Asked[] = []
const said: Frame[] = []
const kept: { id: string; key: unknown; text: unknown; topic: unknown }[] = []
let lost = false
let mute = false
let replays = true
let offline = false
let waiting = 0
let held: Promise<void> | null = null
let ids = 0
const sockets: Socket[] = []

const lineOf = (one: (typeof kept)[number]) => ({ id: one.id, from: 'ann', text: one.text, at: 1, verified: true, groups: [], avatar: null, image: null, images: [] })

class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    setTimeout(() => {
      this.readyState = 1
      this.onopen?.()
    }, 1)
  }
  hear(frame: Frame) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) })
  }
  line(one: (typeof kept)[number]) {
    this.hear({ type: 'message', topic: one.topic, ...lineOf(one) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') {
      this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
      if (replays) for (const one of kept) this.line(one)
    }
    if (frame.type !== 'say') return
    said.push(frame)
    const had = kept.find((one) => one.key === frame.key)
    const one = had ?? { id: `${++ids}-0`, key: frame.key, text: frame.text, topic: frame.topic }
    if (!had) kept.push(one)
    if (mute) return
    if (lost) return this.close()
    this.hear({ type: 'ack', rid: frame.rid, id: one.id, ...(had ? { again: true } : {}) })
    if (!had) this.line(one)
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}

const target = new EventTarget()
Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  window: Object.assign(target, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } })
})

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = String(input)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  const pages = /\/groups\/([^/]+)\/messages/.exec(path)
  if (pages && !replays) {
    if (offline) throw new TypeError('Failed to fetch')
    const talk = kept.filter((one) => String(one.topic).endsWith(`${pages[1]}/talk`)).map(lineOf)
    waiting += held ? 1 : 0
    await held
    return Response.json({ talk })
  }
  if (init.method !== 'POST') return Response.json(path.startsWith('/api/dm/') ? { lines: [] } : [])
  asked.push({ path, key: (init.headers as Record<string, string>)['idempotency-key'] })
  if (lost) throw new TypeError('Failed to fetch')
  return Response.json({ id: 7, from: 'ann', to: 'bob', text: 'hi', at: 1, images: [], reply: null, name: 'cats-1' }, { status: 201 })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { sendDm, sendMascot } = await import('../src/infra/atoms/dm-atoms.ts')
const { createGroup } = await import('../src/infra/atoms/groups-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { startRt } = await import('../src/infra/rt/client.ts')
const { sendKey } = await import('../src/infra/send-key.ts')

store.set(meAtom, 'ann')

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
const keysOf = () => asked.map((one) => one.key)

beforeEach(() => {
  asked.length = 0
  lost = false
})

const GROUP = { name: 'cats', badge: 'C', color: '#fff', text_color: null, about: '', public: true }

for (const [what, send, other] of [
  ['a direct message', () => sendDm('bob', 'hi'), () => sendDm('bob', 'other')],
  ['a mood', () => sendMascot('bob', 'wave'), () => sendDm('bob', 'other mood')],
  ['a group', () => createGroup(GROUP), () => createGroup({ ...GROUP, name: 'dogs' })]
] as const) {
  test(`${what} sent again after a lost answer carries the first key`, async () => {
    lost = true
    await send()
    await send()
    lost = false
    await send()
    await send()
    await other()
    const keys = keysOf()
    assert.match(keys[0] ?? '', /^[0-9a-f-]{36}$/)
    assert.deepEqual(keys.slice(0, 3), [keys[0], keys[0], keys[0]])
    assert.equal(new Set(keys).size, 3, 'after it went through, the next one is new')
  })
}

test('another account never sends with the last one\'s key', async () => {
  lost = true
  await sendDm('bob', 'mine')
  store.set(meAtom, 'cat')
  await sendDm('bob', 'mine')
  store.set(meAtom, 'ann')
  assert.equal(new Set(keysOf()).size, 2)
})

test('two of the same at once are two, and moving on forgets what was lost', () => {
  const first = sendKey('room', 'lol')
  const second = sendKey('room', 'lol')
  assert.notEqual(first.key, second.key)
  first.lost()
  second.lost()
  const again = [sendKey('room', 'lol'), sendKey('room', 'lol')]
  assert.deepEqual(again.map((one) => one.key), [first.key, second.key])
  again[0]!.lost()
  again[0]!.sent()
  again[1]!.sent()
  const elsewhere = sendKey('room 2', 'lol')
  assert.notEqual(elsewhere.key, first.key)
  elsewhere.sent()
  const moved = sendKey('room', 'ok')
  moved.sent()
  assert.notEqual(sendKey('room', 'lol').key, first.key)
})

test('a send that went out forgets what was lost before, but not the one in the box', () => {
  const [boxed, gone] = [sendKey('box room', 'in the box'), sendKey('box room', 'let go')]
  boxed.lost()
  gone.lost()
  sendKey('box room', 'other').sent(boxed.key)
  assert.equal(sendKey('box room', 'in the box').key, boxed.key)
  assert.notEqual(sendKey('box room', 'let go').key, gone.key)
})

test('a chat line sent again after the socket dropped is one line, and leaves nothing pending', async () => {
  startRt()
  const room = serverChat('cats')
  const leave = room.join()
  room.showChannel('talk')
  await until(() => store.get(room.phaseAtom) === 'open')
  const press = async (text: string) => {
    store.set(room.draftAtom, text)
    await room.send()
  }
  lost = true
  await press('hello')
  await until(() => store.get(room.draftAtom) === 'hello')
  lost = false
  await until(() => store.get(room.phaseAtom) === 'open' && store.get(room.linesAtom).length === 1)
  await room.send()
  await until(() => said.length === 2)
  await settle()
  assert.equal(said[1]!.key, said[0]!.key)
  assert.match(String(said[0]!.key), /^[0-9a-f-]{36}$/)
  assert.deepEqual(store.get(room.linesAtom).map((line) => line.text), ['hello'])
  assert.deepEqual(store.get(room.pendingAtom).filter((line) => line.pending === 'sending'), [])
  assert.equal(store.get(room.draftAtom), '')
  await press('hello')
  await until(() => said.length === 3)
  await settle()
  assert.notEqual(said[2]!.key, said[0]!.key, 'saying it again on purpose is a new line')
  assert.equal(store.get(room.linesAtom).length, 2)
  leave()
})

const type = (room: ReturnType<typeof serverChat>, text: string) => {
  room.setDraft('')
  for (let i = 1; i <= text.length; i++) room.setDraft(text.slice(0, i))
}

for (const [what, letGo] of [
  ['emptied', (room: ReturnType<typeof serverChat>) => room.setDraft('')],
  ['changed', (room: ReturnType<typeof serverChat>) => room.setDraft('ok then')]
] as const) {
  test(`a chat line typed again after the put back one was ${what} is a new line`, async () => {
    startRt()
    const room = serverChat(`let-go-${what}`)
    const leave = room.join()
    room.showChannel('talk')
    await until(() => store.get(room.phaseAtom) === 'open')
    const from = said.length
    type(room, 'ok')
    lost = true
    await room.send()
    await until(() => store.get(room.draftAtom) === 'ok')
    lost = false
    await until(() => store.get(room.phaseAtom) === 'open' && store.get(room.linesAtom).length === 1)
    letGo(room)
    room.showChannel('other')
    room.showChannel('talk')
    type(room, 'ok')
    await room.send()
    await until(() => said.length === from + 2)
    await settle()
    assert.notEqual(said[from + 1]!.key, said[from]!.key)
    assert.deepEqual(store.get(room.linesAtom).map((line) => line.text), ['ok', 'ok'])
    leave()
  })
}

test('a put back chat line keeps its key over a channel switch, and one typed while it was out does not', async () => {
  startRt()
  const room = serverChat('switch')
  const leave = room.join()
  room.showChannel('talk')
  await until(() => store.get(room.phaseAtom) === 'open')
  const from = said.length
  const open = () => until(() => store.get(room.phaseAtom) === 'open')
  type(room, 'ok')
  lost = true
  await room.send()
  await until(() => store.get(room.draftAtom) === 'ok')
  lost = false
  await open()
  room.showChannel('other')
  room.showChannel('talk')
  mute = true
  await room.send()
  await until(() => said.length === from + 2)
  type(room, 'ok')
  mute = false
  sockets.at(-1)!.close()
  await until(() => store.get(room.pendingAtom).every((line) => line.pending !== 'sending'))
  await open()
  await room.send()
  await until(() => said.length === from + 3)
  assert.equal(said[from + 1]!.key, said[from]!.key)
  assert.notEqual(said[from + 2]!.key, said[from]!.key)
  leave()
})

for (const [what, down] of [
  ['', false],
  [', also when the catch up fails', true]
] as const) {
  test(`the first line of an empty channel is shown once after a lost answer${what}`, async () => {
    startRt()
    const server = down ? 'empty-down' : 'empty'
    const room = serverChat(server)
    const leave = room.join()
    room.showChannel('talk')
    await until(() => store.get(room.phaseAtom) === 'open')
    replays = false
    offline = down
    const from = said.length
    const links = sockets.length
    type(room, 'ok')
    lost = true
    await room.send()
    await until(() => store.get(room.draftAtom) === 'ok')
    lost = false
    await until(() => sockets.length > links && store.get(room.phaseAtom) === 'open')
    await settle(50)
    assert.equal(store.get(room.linesAtom).length, down ? 0 : 1)
    offline = false
    await room.send()
    await until(() => said.length === from + 2)
    await settle()
    replays = true
    assert.equal(said[from + 1]!.key, said[from]!.key)
    assert.deepEqual(store.get(room.linesAtom).map((line) => line.text), ['ok'])
    assert.deepEqual(store.get(room.pendingAtom).filter((line) => line.pending === 'sending'), [])
    leave()
  })
}

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  test(`a catch up asked for by the last account is not shown after ${what}`, async () => {
    startRt()
    const server = `swap-${next}`
    waiting = 0
    const room = serverChat(server)
    const leave = room.join()
    room.showChannel('talk')
    await until(() => store.get(room.phaseAtom) === 'open')
    replays = false
    let free: () => void = () => undefined
    held = new Promise((done) => (free = done))
    kept.push({ id: `${++ids}-0`, key: null, text: 'for ann only', topic: `chat:${server}/talk` })
    sockets.at(-1)!.close()
    await until(() => waiting > 0)
    kept.pop()
    store.set(meAtom, next)
    await settle(50)
    free()
    held = null
    await settle(50)
    assert.deepEqual(store.get(room.linesAtom), [])
    store.set(meAtom, 'ann')
    replays = true
    leave()
  })
}

test('an encrypted group line keeps its key while put back, and loses it once let go', async () => {
  const room = serverChat('sealed')
  const leave = room.join()
  room.showChannel('talk')
  const keys: string[] = []
  let failed: string | null = 'lost'
  room.seal = {
    send: async (_channel, _text, _reply, _taken, key) => {
      keys.push(key)
      return failed
    },
    older: async () => ({ lines: [], next: null }),
    react: () => undefined,
    sealing: () => null
  }
  type(room, 'ok')
  await room.send()
  assert.equal(store.get(room.draftAtom), 'ok')
  await room.send()
  assert.equal(keys[1], keys[0])
  type(room, 'ok')
  failed = null
  await room.send()
  assert.notEqual(keys[2], keys[0])
  assert.equal(store.get(room.draftAtom), '')
  leave()
})

for (const [what, send] of [
  ['a mood', () => sendMascot('bob', 'wave')],
  ['a group', () => createGroup({ ...GROUP, name: 'late' })]
] as const) {
  test(`${what} sent again long after a lost answer is a new one`, async (t) => {
    lost = true
    await send()
    lost = false
    const now = Date.now()
    t.mock.method(Date, 'now', () => now + 5 * 60_000)
    await send()
    assert.equal(new Set(keysOf()).size, 2)
  })
}

after(() => {
  for (const socket of sockets) socket.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
