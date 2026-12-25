import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>

const LOG_IN = 'log in to talk'
const posted: { from: string | null; text: unknown; key: unknown }[] = []
const says: Frame[] = []
const auths: Frame[] = []
const sockets: Socket[] = []
let cookie: string | null = null
let meDown = false
let deaf = false
let ticketDown = false
let ticketGate: Promise<void> | null = null
let openGate = () => undefined as void
let ids = 0

class Socket {
  readyState = 0
  account: string | null = null
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    this.account = cookie
    setTimeout(() => {
      this.readyState = 1
      this.onopen?.()
    }, 1)
  }
  hear(frame: Frame) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) })
  }
  line(topic: unknown, from: string | null, text: unknown, id = `${++ids}-0`) {
    this.hear({ type: 'message', topic, id, from, text, at: 1, verified: true, groups: [], avatar: null, images: [] })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type === 'auth') {
      auths.push(frame)
      this.account = String(frame.ticket).split('.')[1] || null
      this.hear({ type: 'authed', ok: true, name: this.account })
    }
    if (frame.type !== 'say') return
    says.push(frame)
    if (!this.account || deaf) return this.hear({ type: 'nack', rid: frame.rid, error: LOG_IN })
    if (frame.as !== this.account) return this.hear({ type: 'nack', rid: frame.rid, error: 'who you post as changed', code: 'post_as_changed' })
    const id = `${++ids}-0`
    posted.push({ from: this.account, text: frame.text, key: frame.key })
    this.hear({ type: 'ack', rid: frame.rid, id })
    this.line(frame.topic, this.account, frame.text, id)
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
globalThis.fetch = (async (input: string | URL | Request) => {
  const path = String(input)
  if (path.includes('/rt/ticket')) {
    const who = cookie
    await ticketGate
    if (ticketDown) throw new TypeError('Failed to fetch')
    return Response.json({ ticket: `ticket.${who ?? ''}`, ttl: 30 })
  }
  if (path.endsWith('/api/me')) {
    if (meDown) throw new TypeError('Failed to fetch')
    return Response.json({ id: cookie, name: cookie, held: [] })
  }
  if (/\/groups\/[^/]+\/messages/.test(path)) return Response.json({})
  if (path.includes('/shield/config')) return Response.json({ enabled: {} })
  return Response.json([])
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { rtIdentify, startRt } = await import('../src/infra/rt/client.ts')
const { startEvents } = await import('../src/infra/events.ts')
await import('../src/infra/atoms/profile-atoms.ts')

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 600 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
type Room = ReturnType<typeof serverChat>
let rooms = 0
let leaveNow = async () => undefined as void
async function enter() {
  startRt()
  const room = serverChat(`late-${++rooms}`)
  let leave = room.join()
  const off = store.sub(meAtom, () => {
    const next = room.join()
    leave()
    leave = next
  })
  room.showChannel('general')
  await until(() => store.get(room.phaseAtom) === 'open')
  room.seedChannels({ general: [] })
  leaveNow = async () => {
    leaveNow = async () => undefined
    off()
    leave()
    await settle(150)
  }
  return { room, leave: () => leaveNow() }
}
const say = (room: Room, text: string) => {
  room.setDraft(text)
  return room.send()
}
const draft = (room: Room) => store.get(room.draftAtom)
const words = (room: Room) => store.get(room.visibleLinesAtom).map((line) => line.text)
const live = () => sockets.at(-1)!
const become = (name: string | null) => {
  cookie = name
  store.set(meAtom, name)
  rtIdentify()
}
const gate = () => {
  let pass: () => void = () => undefined
  ticketGate = new Promise((done) => (pass = done))
  openGate = () => {
    ticketGate = null
    openGate = () => undefined
    pass()
  }
  return () => openGate()
}

store.set(meAtom, null)
startEvents()

beforeEach(async () => {
  meDown = deaf = ticketDown = false
  openGate()
  await leaveNow()
  become(null)
  await until(() => live()?.readyState === 1 && live().account === null)
  await settle(50)
  posted.length = says.length = auths.length = 0
})

test('a line sent right after logging in waits until the connection knows who it is', async () => {
  const { room, leave } = await enter()
  const open = gate()
  become('ann')
  await say(room, 'first words')
  await until(() => words(room).length > 0)
  assert.equal(store.get(room.noticeAtom), null)
  assert.deepEqual(words(room), ['first words'])
  assert.equal(says.length, 0)
  open()
  await until(() => posted.length > 0)
  await settle(900)
  assert.deepEqual(posted.map((one) => [one.from, one.text]), [['ann', 'first words']])
  assert.deepEqual(words(room), ['first words'])
  assert.equal(draft(room), '')
  live().line(says[0]!.topic, 'bob', 'hello ann')
  assert.deepEqual(words(room), ['first words', 'hello ann'])
  await leave()
})

test('a line sent right after logging in goes out once when the ticket fails', async () => {
  const { room, leave } = await enter()
  const open = gate()
  const before = sockets.length
  become('ann')
  await say(room, 'first words')
  ticketDown = true
  open()
  await until(() => posted.length > 0)
  await settle(900)
  assert.deepEqual(posted.map((one) => [one.from, one.text]), [['ann', 'first words']])
  assert.equal(says.length, 1)
  assert.equal(sockets.length, before + 1)
  assert.equal(draft(room), '')
  await leave()
})

test('a refused line leaves the chat open when the login is fine, and the next press sends it once', async () => {
  become('ann')
  await until(() => live().account === 'ann')
  const { room, leave } = await enter()
  live().account = null
  await say(room, 'my words')
  await until(() => draft(room) === 'my words')
  assert.equal(store.get(room.noticeAtom)?.words, LOG_IN)
  await until(() => live().account === 'ann')
  assert.equal(store.get(meAtom), 'ann')
  assert.equal(store.get(room.phaseAtom), 'open')
  live().line(says[0]!.topic, 'bob', 'still here')
  assert.ok(words(room).includes('still here'))
  await room.send()
  await until(() => posted.length > 0)
  await settle(900)
  assert.deepEqual(posted.map((one) => [one.from, one.text]), [['ann', 'my words']])
  assert.equal(draft(room), '')
  await leave()
})

for (const [what, down] of [['the login is fine', false], ['nobody can say who is signed in', true]] as const) {
  test(`a line refused every time asks again only when pressed while ${what}`, async () => {
    become('ann')
    await until(() => live().account === 'ann')
    await settle(50)
    auths.length = 0
    const { room, leave } = await enter()
    const before = sockets.length
    deaf = true
    meDown = down
    for (const n of [1, 2]) {
      if (n === 1) room.setDraft('my words')
      await room.send()
      await until(() => says.length === n && draft(room) === 'my words')
      await settle(1200)
      assert.equal(says.length, n)
      assert.ok(auths.length <= n, `${auths.length} auths after ${n} presses`)
    }
    assert.equal(sockets.length, before)
    assert.equal(store.get(room.phaseAtom), 'open')
    assert.equal(store.get(meAtom), 'ann')
    assert.deepEqual(posted, [])
    await leave()
  })
}

test('a login that really ended still signs the page out and keeps the words for that account', async () => {
  become('ann')
  await until(() => live().account === 'ann')
  const { room, leave } = await enter()
  cookie = null
  live().account = null
  await say(room, 'from ann')
  await until(() => store.get(meAtom) === null)
  await settle(900)
  assert.equal(draft(room), '')
  assert.deepEqual(posted, [])
  assert.equal(store.get(room.phaseAtom), 'open')
  become('cat')
  await settle(900)
  assert.equal(draft(room), '')
  become('ann')
  await until(() => draft(room) === 'from ann')
  assert.deepEqual(posted, [])
  await leave()
})

test('a waiting line never goes out as the account that signs in next', async () => {
  const { room, leave } = await enter()
  const open = gate()
  become('ann')
  await say(room, 'from ann')
  become('cat')
  open()
  await until(() => live().account === 'cat')
  await settle(900)
  assert.deepEqual(posted, [])
  assert.equal(draft(room), '')
  assert.equal(store.get(room.phaseAtom), 'open')
  await say(room, 'from cat')
  await until(() => posted.length > 0)
  become('ann')
  await until(() => draft(room) === 'from ann')
  assert.deepEqual(posted.map((one) => [one.from, one.text]), [['cat', 'from cat']])
  await leave()
})

test('a waiting line stays with its account after logging out, and is sent once', async () => {
  const { room, leave } = await enter()
  const open = gate()
  become('ann')
  await say(room, 'from ann')
  become(null)
  open()
  await settle(900)
  assert.deepEqual(posted, [])
  assert.equal(draft(room), '')
  assert.equal(store.get(room.phaseAtom), 'open')
  become('ann')
  await until(() => draft(room) === 'from ann')
  await room.send()
  await until(() => posted.length > 0)
  await settle(900)
  assert.deepEqual(posted.map((one) => [one.from, one.text]), [['ann', 'from ann']])
  assert.equal(draft(room), '')
  await leave()
})

after(() => {
  for (const socket of sockets) socket.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
