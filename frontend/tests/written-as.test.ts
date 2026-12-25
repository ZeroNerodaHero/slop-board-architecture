import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
type Call = { path: string; body: Frame }

const CHANGED = { error: 'who you post as changed', code: 'post_as_changed' }
const posted: { from: string; text: unknown }[] = []
const frames: Frame[] = []
const calls: Call[] = []
const sockets: Socket[] = []
let cookie = 'ann'
let meDown = 0
let meGate: Promise<void> | null = null
let dialGate: Promise<void> | null = null
let ids = 0
let ticketDown = false

class Socket {
  readyState = 0
  account = ''
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    void (dialGate ?? Promise.resolve()).then(() =>
      setTimeout(() => {
        this.readyState = 1
        this.account = cookie
        this.onopen?.()
      }, 1)
    )
  }
  hear(frame: Frame) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'auth') this.account = cookie
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type !== 'say' && frame.type !== 'react') return
    frames.push(frame)
    if (frame.as !== undefined && frame.as !== this.account) return this.hear({ type: 'nack', rid: frame.rid, ...CHANGED })
    const id = `${++ids}-0`
    this.hear({ type: 'ack', rid: frame.rid, id })
    if (frame.type === 'react') return
    posted.push({ from: this.account, text: frame.text })
    this.hear({ type: 'message', topic: frame.topic, id, from: this.account, text: frame.text, at: 1, verified: true, groups: [], avatar: null, images: [] })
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
  if (path.includes('/rt/ticket') && ticketDown) throw new TypeError('Failed to fetch')
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path.endsWith('/api/me')) {
    await meGate
    if (meDown > 0) {
      meDown--
      throw new TypeError('Failed to fetch')
    }
    return Response.json({ id: cookie, name: cookie, held: [] })
  }
  if (/\/groups\/[^/]+\/messages/.test(path)) return Response.json({})
  if (path.includes('/shield/config')) return Response.json({ enabled: {} })
  if (!init.method || init.method === 'GET') return Response.json(path.startsWith('/api/dm/') ? { lines: [] } : [])
  const body = JSON.parse(String(init.body ?? '{}')) as Frame
  calls.push({ path, body })
  if (body.as !== undefined && body.as !== cookie) return Response.json(CHANGED, { status: 409 })
  posted.push({ from: cookie, text: body.text ?? body.mascot ?? body.emoji ?? 'sealed' })
  return Response.json({ id: ++ids, from: cookie, to: 'bob', text: 'x', at: 1, images: [], reply: null, reactions: [] }, { status: 201 })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { dmNoticeAtom, nudgeShield, reactDm, sendDm, sendMascot } = await import('../src/infra/atoms/dm-atoms.ts')
const { api } = await import('../src/infra/api.ts')
const { groupApi } = await import('../src/infra/shield/group-api.ts')
const { startRt } = await import('../src/infra/rt/client.ts')
const { startEvents } = await import('../src/infra/events.ts')
await import('../src/infra/atoms/profile-atoms.ts')

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 600 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
type Room = ReturnType<typeof serverChat>
let rooms = 0
async function enter() {
  startRt()
  const room = serverChat(`written-${++rooms}`)
  let leave = room.join()
  const off = store.sub(meAtom, () => {
    const next = room.join()
    leave()
    leave = next
  })
  room.showChannel('general')
  await until(() => store.get(room.phaseAtom) === 'open')
  room.seedChannels({ general: [] })
  return { room, leave: () => (off(), leave()) }
}
const say = (room: Room, text: string) => {
  room.setDraft(text)
  return room.send()
}
const draft = (room: Room) => store.get(room.draftAtom)
const signIn = (name: string) => {
  cookie = name
  for (const socket of sockets) socket.account = name
}

store.set(meAtom, 'ann')
startEvents()

beforeEach(async () => {
  meDown = 0
  ticketDown = false
  meGate = dialGate = null
  signIn('ann')
  store.set(meAtom, 'ann')
  store.set(viewerUnsureAtom, false)
  await settle(50)
  posted.length = frames.length = calls.length = 0
})

test('a chat line carries the account it was written as', async () => {
  const { room, leave } = await enter()
  await say(room, 'hello')
  await until(() => posted.length === 1)
  assert.equal(frames[0]!.as, 'ann')
  assert.deepEqual(posted, [{ from: 'ann', text: 'hello' }])
  leave()
})

test('a chat line that is not taken goes back to the box of the account it was written as', async () => {
  const { room, leave } = await enter()
  let answer: () => void = () => undefined
  meGate = new Promise((done) => (answer = done))
  signIn('cat')
  await say(room, 'from ann')
  await until(() => frames.length === 1 && draft(room) === 'from ann')
  assert.equal(store.get(room.noticeAtom)?.words, 'who you post as changed')
  await room.send()
  await until(() => frames.length === 2 && draft(room) === 'from ann')
  answer()
  await until(() => store.get(meAtom) === 'cat')
  await settle(900)
  assert.equal(draft(room), '')
  assert.deepEqual(store.get(room.visibleLinesAtom), [])
  assert.deepEqual(posted, [])
  await say(room, 'from cat')
  await until(() => posted.length === 1)
  assert.deepEqual(posted, [{ from: 'cat', text: 'from cat' }])
  signIn('ann')
  store.set(meAtom, 'ann')
  await until(() => draft(room) === 'from ann')
  await room.send()
  await until(() => posted.length === 2)
  assert.deepEqual(posted[1], { from: 'ann', text: 'from ann' })
  leave()
})

test('a chat line keeps its account while the page cannot ask who is signed in', async () => {
  const { room, leave } = await enter()
  signIn('cat')
  meDown = Infinity
  for (const n of [1, 2]) {
    await say(room, 'from ann')
    await until(() => frames.length === n && draft(room) === 'from ann')
  }
  meDown = 1
  await until(() => store.get(meAtom) === 'cat')
  assert.deepEqual(posted, [])
  assert.equal(draft(room), '')
  leave()
  await settle(150)
})

test('the link stays up when a line is refused again before the page knows who is signed in', async () => {
  const { room, leave } = await enter()
  const open = sockets.length
  signIn('cat')
  meDown = Infinity
  ticketDown = true
  for (const n of [1, 2, 3]) {
    await say(room, 'from ann')
    await until(() => frames.length === n && draft(room) === 'from ann')
    await settle(60)
  }
  assert.equal(sockets.length, open)
  assert.equal(sockets.at(-1)!.readyState, 1)
  meDown = 1
  ticketDown = false
  await until(() => store.get(meAtom) === 'cat')
  leave()
  await settle(150)
})

for (const [now, kept] of [['ann', [{ from: 'ann', text: 'from ann' }]], ['cat', []]] as const) {
  test(`a chat line carries the account it was written as while the page asks who is signed in, ${now}`, async () => {
    const { room, leave } = await enter()
    signIn(now)
    store.set(meAtom, undefined)
    await say(room, 'from ann')
    await until(() => frames.length === 1)
    assert.equal(frames[0]!.as, 'ann')
    await settle(60)
    assert.deepEqual(posted, kept)
    store.set(meAtom, now)
    await settle(900)
    assert.equal(draft(room), '')
    assert.deepEqual(posted, kept)
    if (now === 'cat') {
      signIn('ann')
      store.set(meAtom, 'ann')
      await until(() => draft(room) === 'from ann')
    }
    leave()
    await settle(150)
  })
}

test('a chat line held while the link is down keeps its account', async () => {
  const { room, leave } = await enter()
  let dial: () => void = () => undefined
  dialGate = new Promise((done) => (dial = done))
  sockets.at(-1)!.close()
  assert.equal(store.get(room.phaseAtom), 'open')
  await say(room, 'held')
  assert.equal(frames.length, 0)
  await settle(600)
  signIn('cat')
  dial()
  await until(() => frames.length === 1)
  assert.equal(frames[0]!.as, 'ann')
  await until(() => store.get(meAtom) === 'cat')
  assert.deepEqual(posted, [])
  assert.equal(draft(room), '')
  signIn('ann')
  store.set(meAtom, 'ann')
  await until(() => draft(room) === 'held')
  leave()
  await settle(150)
})

test('words left in the box stay with their account when tried again before it is known', async () => {
  const { room, leave } = await enter()
  room.setDraft('from ann')
  store.set(meAtom, undefined)
  const sending = room.send(true)
  signIn('cat')
  store.set(meAtom, 'cat')
  await sending
  await settle(900)
  assert.deepEqual(posted, [])
  assert.equal(draft(room), '')
  signIn('ann')
  store.set(meAtom, 'ann')
  await until(() => draft(room) === 'from ann')
  leave()
  await settle(150)
})

test('a line that was not sent stays with the account it was written as', async () => {
  const { room, leave } = await enter()
  store.set(room.pendingAtom, [{ id: 'pending-0', from: 'ann', text: 'lost before', at: 1, verified: true, groups: [], avatar: null, images: [], channel: 'general', pending: 'failed' }])
  const drawn = new Set<string>()
  const off = store.sub(room.visibleLinesAtom, () => store.get(room.visibleLinesAtom).forEach((line) => drawn.add(line.text)))
  signIn('cat')
  await say(room, 'from ann')
  await until(() => store.get(meAtom) === 'cat')
  assert.deepEqual(store.get(room.pendingAtom), [])
  await settle(600)
  off()
  assert.equal(drawn.has('from ann'), false)
  leave()
  await settle(150)
})

test('an encrypted line and a reaction carry the account they were written as', async () => {
  const { room, leave } = await enter()
  const line = { id: '1-0', from: 'bob', text: 'hi', at: 1, verified: true, groups: [], avatar: null, images: [], channel: 'general' }
  room.react(line, '🔥')
  await until(() => frames.length === 1)
  assert.equal(frames[0]!.as, 'ann')
  const asked: unknown[] = []
  room.seal = {
    send: async (...with_: unknown[]) => (asked.push(with_[5]), null),
    react: (...with_: unknown[]) => asked.push(with_[4]),
    older: async () => ({ lines: [], next: null }),
    sealing: () => null
  }
  room.react({ ...line, sealed: {} }, '🔥')
  await say(room, 'secret')
  assert.deepEqual(asked, ['ann', 'ann'])
  room.seal = null
  await groupApi.send('group', 'general', { sealed: {} as never, blobs: [], mentions: [], as: 'ann' }, 'k')
  await groupApi.react('group', 'general', 's1', '🔥', true, 'ann')
  await api.sendSealedDm('bob', {} as never, [], 'k', 'ann', true)
  assert.deepEqual(calls.map((call) => call.body.as), ['ann', 'ann', 'ann'])
  leave()
  await settle(150)
})

for (const [what, send] of [
  ['message', () => sendDm('bob', 'from ann')],
  ['mood', () => sendMascot('bob', 'heart')],
  ['nudge', () => nudgeShield('bob')],
  ['reaction', () => reactDm('bob', { id: 1 } as never, '🔥')]
] as const) {
  test(`a direct ${what} carries the account it was written as`, async () => {
    await send()
    assert.equal(calls[0]!.body.as, 'ann')
    assert.equal(posted.length, 1)
    signIn('cat')
    await send()
    assert.equal(calls[1]!.body.as, 'ann')
    assert.equal(posted.length, 1)
    assert.equal(store.get(dmNoticeAtom)?.words, 'who you post as changed')
    await until(() => store.get(meAtom) === 'cat')
  })
}

after(() => {
  for (const socket of sockets) socket.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
