import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
type Line = ReturnType<typeof lineOf>

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const lineOf = (n: number, text = `line ${n}`, from = 'ann') => ({ id: `${n}-0`, from, text, at: n, verified: true, groups: [], avatar: null, images: [] })

let server = ''
let rooms = 0
let cookie: string | null = null
let isPublic = true
let shield: object | null = null
let refuses = false
let members = new Set<string>()
let lines: Line[] = []
let lineAsks = 0
let gate: Promise<void> | null = null
let joinGate: Promise<void> | null = null
let sockets: Socket[] = []

const reads = (who: string | null) => isPublic || (who !== null && members.has(who))
const every = () => `chat:${server}/*`
const general = () => `chat:${server}/general`

class Socket {
  readyState = 0
  account: string | null = cookie
  topics: string[] = []
  follows = false
  subs: Frame[] = []
  joins = 0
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
  look(rev: unknown) {
    const wants = this.topics.includes(every())
    this.follows = wants && reads(this.account)
    const refused = wants && !this.follows && refuses ? [{ topic: every(), error: 'no such channel' }] : []
    if (refused.length > 0) this.topics = this.topics.filter((t) => t !== every())
    this.hear({ type: 'subbed', rev, topics: this.topics, refused, evicted: [] })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'auth') {
      this.account = String(frame.ticket).split('.')[1] || null
      this.hear({ type: 'authed', ok: true, name: this.account })
      this.look(this.subs.at(-1)?.rev ?? 0)
    }
    if (frame.type === 'sub') {
      const had = this.topics.includes(every())
      this.subs.push(frame)
      this.topics = frame.topics as string[]
      const has = this.topics.includes(every())
      if (has && !had) this.joins += 1
      if (has !== had || (frame.fresh as string[] | undefined)?.includes(every())) return this.look(frame.rev)
      this.hear({ type: 'subbed', rev: frame.rev, topics: this.topics, refused: [], evicted: [] })
    }
    if (frame.type !== 'say') return
    if (!this.follows) return this.hear({ type: 'nack', rid: frame.rid, error: 'subscribe to the topic first' })
    if (!this.account || !members.has(this.account)) return this.hear({ type: 'nack', rid: frame.rid, error: 'join the group first' })
    const line = lineOf(lines.length + 1, String(frame.text), this.account)
    lines.push(line)
    this.hear({ type: 'ack', rid: frame.rid, id: line.id })
    this.hear({ type: 'message', topic: general(), ...line })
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
  innerHeight: 800,
  WebSocket: Socket,
  window: Object.assign(target, { innerHeight: 800, location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } })
})
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = String(input)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: `ticket.${cookie ?? ''}`, ttl: 30 })
  if (path.endsWith('/api/me')) return Response.json({ id: cookie, name: cookie, held: [] })
  if (path.endsWith('/join') && init?.method === 'POST') {
    members.add(cookie!)
    tellJoined(cookie!)
    await joinGate
    return new Response(null, { status: 204 })
  }
  if (/\/groups\/[^/]+\/messages/.test(path)) {
    lineAsks += 1
    const said = reads(cookie) ? Response.json({ general: lines }) : Response.json({ error: 'no such group' }, { status: 404 })
    await gate
    return said
  }
  if (/\/api\/groups\/[^/?]+\?/.test(path)) {
    const mine = cookie !== null && members.has(cookie)
    return Response.json({
      name: server, badge: 'clb', color: '#f2cc60', about: '', members: members.size, mine, owner: false, admin: false, public: isPublic, icon: null, banner: null, member_order: 'name',
      perms: PERMS, roles: [], channels: [{ name: 'general', about: '', home: true }], roster: [], roster_next: null, holders: {}, shield
    })
  }
  if (path.includes('/shield/config')) return Response.json({ enabled: {} })
  return Response.json([])
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { reconnectChat, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { enterRoom, leaveRoom, reloadRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { api } = await import('../src/infra/api.ts')
const { rtIdentify } = await import('../src/infra/rt/client.ts')
const { startEvents } = await import('../src/infra/events.ts')

const settle = (ms = 40) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 200 && !ok(); i++) await settle(10)
  assert.ok(ok(), what)
}
const live = () => sockets.at(-1)!
const chat = () => serverChat(server)
const texts = () => store.get(chat().visibleLinesAtom).map((line) => line.text)
const shows = () => {
  if (store.get(chat().waitingAtom)) return 'loading'
  if (texts().length > 0) return texts().join(', ')
  const room = store.get(roomAtom)!
  return room.public !== false || room.mine || room.admin ? 'nothing yet' : 'members only'
}
const fact = (change: Frame) => live().hear({ type: 'group', group: server, ...change })
const tellJoined = (who: string) => fact({ what: 'joined', who, avatar: null, joined: 1, members: members.size })
const heldBack = () => {
  let go = () => undefined as void
  const held = new Promise<void>((done) => (go = done as () => void))
  return { held, go }
}
const hears = async (text: string) => {
  const line = lineOf(lines.length + 1, text, 'bob')
  lines.push(line)
  if (live().follows) live().hear({ type: 'message', topic: general(), ...line })
  await settle()
  return texts().includes(text)
}
const says = async (text: string) => {
  chat().setDraft(text)
  await chat().send()
  await settle()
  return lines.some((line) => line.text === text) && texts().filter((one) => one === text).length === 1
}
async function open(who: string | null) {
  cookie = who
  store.set(meAtom, who)
  rtIdentify()
  server = `again${++rooms}`
  enterRoom(server)
  chat().showChannel('general')
  await until(() => store.get(roomAtom) !== null && live()?.readyState === 1 && live().account === who, 'the page did not open')
  await settle(80)
}
const goPrivate = async () => {
  isPublic = false
  if (!reads(live().account)) {
    live().follows = false
    if (refuses) {
      live().topics = live().topics.filter((t) => t !== every())
      live().hear({ type: 'subbed', rev: live().subs.at(-1)!.rev, topics: live().topics, refused: [{ topic: every(), error: 'no such channel' }], evicted: [] })
    }
  }
  fact({ what: 'access', public: false })
  await settle()
}
const goPublic = () => {
  isPublic = true
  fact({ what: 'access', public: true })
}
const watched = () => {
  const seen: string[] = []
  const look = () => {
    const now = shows()
    if (seen.at(-1) !== now) seen.push(now)
  }
  const soon = () => queueMicrotask(look)
  const offs = [store.sub(roomAtom, soon), store.sub(chat().waitingAtom, soon), store.sub(chat().visibleLinesAtom, soon)]
  look()
  return { seen, off: () => offs.forEach((off) => off()) }
}

startEvents()

beforeEach(() => {
  isPublic = true
  shield = null
  refuses = false
  members = new Set(['bob'])
  lines = [lineOf(1), lineOf(2)]
  lineAsks = 0
  gate = joinGate = null
})
afterEach(async () => {
  leaveRoom()
  await settle(150)
})

for (const how of ['keeps the topic with no channels', 'refuses the topic'] as const)
  for (const who of [null, 'cat'] as const) {
    const viewer = who ?? 'a guest'
    test(`opened up while ${viewer} has the page open, the server ${how}: the lines come and go on`, async () => {
      refuses = how === 'refuses the topic'
      isPublic = false
      await open(who)
      assert.equal(shows(), 'members only')
      const { held, go } = heldBack()
      gate = held
      const watch = watched()
      goPublic()
      await settle()
      assert.equal(shows(), 'loading')
      go()
      await until(() => shows() === 'line 1, line 2', 'the lines did not come')
      watch.off()
      assert.deepEqual(watch.seen, ['members only', 'loading', 'line 1, line 2'])
      assert.equal(await hears('fresh'), true)
      assert.equal(store.get(chat().phaseAtom), 'open')
    })

    test(`closed and opened up again while ${viewer} has the page open, the server ${how}: the lines go on`, async () => {
      refuses = how === 'refuses the topic'
      await open(who)
      assert.equal(await hears('before'), true)
      chat().setDraft('half a line')
      await goPrivate()
      assert.equal(store.get(roomAtom)?.public, false)
      assert.equal(shows(), 'members only')
      assert.equal(await hears('meanwhile'), false)
      assert.equal(shows(), 'members only')
      assert.equal(store.get(chat().draftAtom), 'half a line')
      goPublic()
      await until(() => texts().includes('meanwhile'), 'the line said meanwhile did not come')
      assert.equal(await hears('fresh'), true)
      assert.deepEqual(texts(), ['line 1', 'line 2', 'before', 'meanwhile', 'fresh'])
    })
  }

for (const how of ['keeps the topic with no channels', 'refuses the topic'] as const)
  test(`joined somewhere else, the server ${how}: the lines come, go on and one can be said`, async () => {
    refuses = how === 'refuses the topic'
    isPublic = false
    await open('cat')
    assert.equal(shows(), 'members only')
    const { held, go } = heldBack()
    gate = held
    const watch = watched()
    members.add('cat')
    tellJoined('cat')
    await settle()
    assert.equal(shows(), 'loading')
    go()
    await until(() => shows() === 'line 1, line 2', 'the lines did not come')
    watch.off()
    assert.deepEqual(watch.seen, ['members only', 'loading', 'line 1, line 2'])
    assert.equal(await hears('fresh'), true)
    assert.equal(await says('hello'), true)
  })

for (const what of ['left', 'banned'] as const)
  test(`a member who ${what === 'left' ? 'left or was kicked' : 'was banned'} with the page open reads no more, and all of it again after joining`, async () => {
    members.add('cat')
    isPublic = false
    await open('cat')
    assert.equal(shows(), 'line 1, line 2')
    members.delete('cat')
    live().follows = false
    fact({ what, who: 'cat', members: members.size, reason: '' })
    await until(() => shows() === 'members only', 'the lines stayed')
    assert.equal(await hears('meanwhile'), false)
    members.add('cat')
    tellJoined('cat')
    await until(() => shows() === 'line 1, line 2, meanwhile', 'the lines did not come back')
    assert.equal(await hears('fresh'), true)
  })

test('the page says to join at the press, until you are in the group', async () => {
  await open('cat')
  const press = async () => {
    chat().setDraft('hello')
    await chat().send()
    await settle()
    const notice = store.get(chat().noticeAtom)
    return notice?.kind === 'error' ? notice.words : null
  }
  assert.equal(await press(), 'join the group first')
  assert.deepEqual([texts(), store.get(chat().draftAtom)], [['line 1', 'line 2'], 'hello'])
  members.add('cat')
  tellJoined('cat')
  chat().clearNotice()
  assert.equal(await press(), null)
  assert.deepEqual([texts(), store.get(chat().draftAtom)], [['line 1', 'line 2', 'hello'], ''])
  members.delete('cat')
  fact({ what: 'left', who: 'cat', members: members.size })
  assert.equal(await press(), 'join the group first')
  await settle(80)
  assert.deepEqual(texts(), ['line 1', 'line 2', 'hello'])
})

test('a member who left a public group reads on', async () => {
  members.add('cat')
  await open('cat')
  const before = store.get(chat().linesAtom)
  members.delete('cat')
  fact({ what: 'left', who: 'cat', members: members.size })
  await settle(80)
  assert.equal(store.get(roomAtom)?.mine, false)
  assert.equal(store.get(chat().linesAtom), before)
  assert.equal(await hears('fresh'), true)
})

for (const [when, waits] of [['before', true], ['after', false]] as const)
  test(`the page's own join asks no more than it did, the fact read ${when} the answer`, async () => {
    isPublic = false
    await open('cat')
    lineAsks = 0
    const joins = live().joins
    const { held, go } = heldBack()
    if (waits) joinGate = held
    const joining = api.joinGroup(server)
    if (waits) await settle(80)
    go()
    await joining
    reconnectChat()
    await reloadRoom()
    await settle(120)
    assert.equal(lineAsks, 2)
    assert.equal(live().joins, joins)
    assert.equal(await hears('fresh'), true)
    assert.equal(await says('hello'), true)
  })

test("a member's page is left alone when the group is opened up, closed and reloaded", async () => {
  members.add('cat')
  isPublic = false
  await open('cat')
  assert.equal(shows(), 'line 1, line 2')
  chat().setDraft('half a line')
  chat().setFollowing(false)
  const before = { lines: store.get(chat().linesAtom), scroll: store.get(chat().scrollAtom), asks: lineAsks, subs: live().subs.length, sockets: sockets.length }
  const phases: string[] = []
  const off = store.sub(chat().phaseAtom, () => phases.push(store.get(chat().phaseAtom)))
  goPublic()
  await settle()
  await goPrivate()
  goPublic()
  await reloadRoom()
  await settle()
  off()
  assert.deepEqual(phases, [])
  assert.equal(store.get(chat().linesAtom), before.lines)
  assert.equal(store.get(chat().scrollAtom), before.scroll)
  assert.equal(store.get(chat().draftAtom), 'half a line')
  assert.deepEqual([lineAsks, live().subs.length, sockets.length], [before.asks, before.subs, before.sockets])
})

test('an outsider told twice that the group is open keeps the chat, the draft and the lines', async () => {
  await open('cat')
  chat().setDraft('half a line')
  const phases: string[] = []
  const off = store.sub(chat().phaseAtom, () => phases.push(store.get(chat().phaseAtom)))
  goPublic()
  goPublic()
  await settle(80)
  off()
  assert.deepEqual(phases, [])
  assert.deepEqual(texts(), ['line 1', 'line 2'])
  assert.equal(store.get(chat().draftAtom), 'half a line')
})

test('an encrypted group joined somewhere else asks for its lines and nothing more', async () => {
  isPublic = false
  shield = { id: 's1', epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 }
  await open('cat')
  const freshSubs = () => live().subs.filter((sub) => sub.fresh !== undefined).length
  const before = { asks: lineAsks, fresh: freshSubs() }
  members.add('cat')
  tellJoined('cat')
  await settle(80)
  assert.equal(lineAsks, before.asks + 1)
  assert.equal(freshSubs(), before.fresh)
})

after(() => {
  for (const socket of sockets) socket.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
