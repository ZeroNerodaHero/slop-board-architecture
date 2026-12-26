import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const heard = new EventTarget()
const kept = new Map<string, string>()
const page = Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {} } })
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  __BUILD__: 'b1',
  location: new URL('http://local/'),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})
AbortSignal.timeout = () => new AbortController().signal

type Frame = Record<string, unknown>
let topics: string[] = []
let rev = 0
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const hear = (frame: Frame) => port.onmessage?.({ data: { kind: 'frame', frame } })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const lineOf = (id: number, text = `line ${id}`) => ({ id: `${id}-0`, from: 'bob', text, at: id, verified: true, groups: [], avatar: null, images: [], reactions: [] })
type Line = ReturnType<typeof lineOf>
const mention = (id: number, channel: string) => ({ id, kind: 'mention', name: 'bob', actor: 'id-bob', verified: true, avatar: null, at: id, read: false, text: 'hey @ann', session: null, channel })

let server = ''
let made = 0
let who: string | null = 'ann'
let channels: Record<string, Line[]> = {}
let muted: string[] = []
let title = 'old title'
let bell: ReturnType<typeof mention>[] = []
let broken: number | null = null
let isPublic = true
let offline = false
let kicked = false

interface Ask { method: string; path: string; who: string | null; answer: () => Promise<void> }
let asks: Ask[] = []
let holds: RegExp | null = null

const bodyOf = (path: string): unknown => {
  const list = Object.keys(channels).map((name) => ({ name, uid: `u-${name}`, about: '', home: name === 'general', kind: 'text' }))
  if (path === '/api/me') return { name: who, id: who && `id-${who}` }
  if (path === '/api/notifications') return { items: bell, settings: {} }
  if (path === '/api/explore') return { yours: [{ name: server, badge: 'clb', color: '#f2cc60', about: '', members: 2, mine: true, title, public: isPublic, channels: list, muted }].filter(() => !kicked), discover: [] }
  if (path === `/api/groups/${server}`)
    return {
      name: server, badge: 'clb', color: '#f2cc60', about: `for ${who}`, members: 2, mine: true, public: isPublic, owner: false, icon: null, banner: null, member_order: 'name', title,
      perms: PERMS, roles: [], channels: list, roster: [], roster_next: null, holders: {}, pins: {}, muted
    }
  if (path.endsWith('/messages')) return channels
  return []
}

globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const { pathname: path } = new URL(String(input), 'http://local')
  if (offline) {
    asks.push({ method: init?.method ?? 'GET', path, who, answer: async () => {} })
    return Promise.reject(new TypeError('Failed to fetch'))
  }
  const down = broken !== null && path.startsWith(`/api/groups/${server}`)
  const said = down ? new Response(JSON.stringify({ error: 'down' }), { status: broken! }) : new Response(JSON.stringify(bodyOf(path)))
  return new Promise<Response>((done) => {
    const ask = { method: init?.method ?? 'GET', path, who, answer: async () => (done(said), await settle()) }
    asks.push(ask)
    if (!holds?.test(path)) done(said)
  })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, roomAtom, roomOwedAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { chatShown, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { voiceCallAtom } = await import('../src/infra/atoms/voice-state.ts')
const { loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { loadMyServers } = await import('../src/infra/atoms/groups-atoms.ts')
const { groupUnreadAtom } = await import('../src/infra/atoms/unread-atoms.ts')
const { followLogin } = await import('../src/infra/atoms/profile-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 100) {
    mock.timers.tick(Math.min(100, left))
    await settle()
  }
}
const chat = () => serverChat(server)
const texts = () => store.get(chat().visibleLinesAtom).map((line) => line.text)
const unread = () => store.get(groupUnreadAtom).get(server) ?? 0
const covered = () => store.get(chat().coveredAtom)
const roomAsks = () => asks.filter((ask) => ask.path === `/api/groups/${server}`)
const lineAsks = () => asks.filter((ask) => ask.path.endsWith('/messages'))
const reads = () => asks.filter((ask) => ask.method !== 'GET' && ask.path.endsWith('/read'))
const counts = (more: Frame = {}) => {
  for (const name of Object.keys(channels)) hear({ type: 'count', topic: `chat:${server}/${name}`, count: 1, ...more })
}
const see = async (state: 'visible' | 'hidden') => {
  page.visibilityState = state
  page.dispatchEvent(new Event('visibilitychange'))
  await settle()
}
const subbed = () => hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
const link = async (on: boolean, more?: Frame) => {
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
  if (on) {
    counts(more)
    subbed()
  }
  await settle()
}
const drop = async (meanwhile = () => {}, more?: Frame) => {
  await link(false)
  meanwhile()
  await link(true, more)
  await pass(4_000)
}
const blink = async () => {
  port.onmessage?.({ data: { kind: 'cut' } })
  port.onmessage?.({ data: { kind: 'resumed' } })
  counts()
  await pass(4_000)
}
const lose = async () => {
  offline = true
  await link(false)
}
const regain = async () => {
  offline = false
  await link(true)
  await pass(60_000)
}
const become = async (name: string | null) => {
  who = name
  store.set(meAtom, name)
  leaveRoom()
  enterRoom(server)
  chat().showChannel('general')
  await settle()
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
let hideChat = () => {}

beforeEach(async () => {
  page.visibilityState = 'visible'
  server = `hidden${++made}`
  who = 'ann'
  channels = { general: [lineOf(1), lineOf(2)], side: [lineOf(3)] }
  muted = []
  title = 'old title'
  bell = []
  broken = null
  isPublic = true
  offline = false
  kicked = false
  holds = null
  store.set(meAtom, 'ann')
  await link(true)
  enterRoom(server)
  chat().showChannel('general')
  hideChat = chatShown(server)
  await settle()
  subbed()
  await loadNotifications()
  await loadMyServers()
  await pass(4_000)
  asks = []
})
afterEach(async () => {
  offline = false
  store.set(viewerUnsureAtom, false)
  hideChat()
  leaveRoom()
  store.set(voiceCallAtom, { ...store.get(voiceCallAtom), phase: 'idle', server: '' })
  await pass(6_000)
})

for (const [how, once] of [['drops', drop], ['blinks', blink]] as const)
  test(`hidden tab, 3 ${how}: the group is not asked for, then once after the tab is shown`, async () => {
    await see('hidden')
    for (let i = 0; i < 3; i++) await once()
    assert.deepEqual([roomAsks().length, lineAsks().length], [0, 0])
    channels.general = [lineOf(1), lineOf(4)]
    await see('visible')
    await pass(60_000)
    assert.deepEqual([roomAsks().length, lineAsks().length], [1, 1])
    assert.deepEqual(texts(), ['line 1', 'line 4'])
    assert.equal(store.get(roomOwedAtom), false)
    await see('hidden')
    await see('visible')
    await pass(60_000)
    assert.deepEqual([roomAsks().length, lineAsks().length], [1, 1])
  })

test('a visible tab asks for the group at each drop, as before', async () => {
  for (let i = 1; i <= 3; i++) {
    await drop()
    assert.deepEqual([roomAsks().length, lineAsks().length], [i, i])
    assert.equal(covered(), false)
  }
})

test('a gap told to a hidden tab is filled once the tab is shown', async () => {
  await see('hidden')
  await drop()
  for (const name of ['general', 'side']) hear({ type: 'gap', topic: `chat:${server}/${name}` })
  await pass(4_000)
  assert.equal(lineAsks().length, 0)
  await see('visible')
  assert.equal(lineAsks().length, 1)
})

test('a mention that came during a drop is told in the hidden tab, and read only once its lines are there', async () => {
  await see('hidden')
  await drop(() => {
    bell = [mention(9, `${server}/general`)]
    channels.general!.push(lineOf(9, 'hey @ann'))
  })
  assert.deepEqual(store.get(notificationsAtom)?.map((n) => [n.id, n.read]), [[9, false]])
  assert.equal(unread(), 1)
  assert.deepEqual([roomAsks().length, lineAsks().length], [0, 0])
  holds = /\/messages$/
  await see('visible')
  await pass(1_000)
  assert.equal(unread(), 1)
  assert.equal(reads().length, 0)
  await lineAsks()[0]!.answer()
  await pass(3_000)
  assert.equal(texts().at(-1), 'hey @ann')
  assert.equal(unread(), 0)
  assert.equal(reads().length, 1)
})

test('a channel muted elsewhere and a new group name reach the hidden tab without the group', async () => {
  bell = [mention(9, `${server}/side`)]
  await loadNotifications()
  assert.equal(unread(), 1)
  await see('hidden')
  await drop(() => {
    muted = ['side']
    title = 'new title'
  })
  assert.equal(unread(), 0)
  assert.equal(store.get(roomAtom)?.title, 'new title')
  assert.equal(roomAsks().length, 0)
})

test('lines the tab may still read stay in sight on return', async () => {
  await see('hidden')
  await drop()
  holds = /groups/
  await see('visible')
  assert.equal(covered(), false)
  assert.deepEqual(texts(), ['line 1', 'line 2'])
})

test('a channel that closed during a drop never shows its old lines on return', async () => {
  chat().showChannel('side')
  await see('hidden')
  await drop(() => delete channels.side)
  assert.equal(covered(), true)
  holds = /groups/
  await see('visible')
  assert.equal(covered(), true)
  await lineAsks()[0]!.answer()
  assert.equal(covered(), true)
  holds = null
  const listed = () => store.get(roomAtom)?.channels?.map((c) => c.name)
  const uncovered: unknown[] = []
  const off = store.sub(chat().coveredAtom, () => covered() || uncovered.push(listed()))
  await roomAsks()[0]!.answer()
  await pass(1_000)
  off()
  assert.equal(covered(), false)
  assert.deepEqual(uncovered, [['general']])
})

test('an old count the worker kept does not prove a channel is still open', async () => {
  await see('hidden')
  await drop(() => {}, { kept: true })
  assert.equal(covered(), true)
  await see('visible')
  assert.equal(covered(), false)
})

test('a refresh that fails on return is made again, and nothing is read until then', async () => {
  await see('hidden')
  await drop(() => (bell = [mention(9, `${server}/general`)]))
  broken = 503
  await see('visible')
  await pass(1_000)
  assert.equal(store.get(roomOwedAtom), true)
  assert.equal(unread(), 1)
  broken = null
  await pass(60_000)
  assert.equal(store.get(roomOwedAtom), false)
  assert.equal(unread(), 0)
})

for (const next of ['bob', null])
  test(`an answer on its way when ${next ?? 'nobody'} takes over is never shown to them`, async () => {
    await see('hidden')
    await drop()
    holds = /groups/
    await see('visible')
    const [room, lines] = [roomAsks()[0]!, lineAsks()[0]!]
    assert.equal(room.who, 'ann')
    holds = null
    channels = { general: [lineOf(1)] }
    await become(next)
    await room.answer()
    await lines.answer()
    assert.equal(store.get(roomAtom)?.about, `for ${who}`)
    assert.deepEqual(texts(), ['line 1'])
    assert.equal(store.get(roomOwedAtom), false)
  })

test('an account that changed while the tab was hidden owes nothing on return', async () => {
  await see('hidden')
  await drop()
  await become('bob')
  asks = []
  await see('visible')
  await pass(4_000)
  assert.deepEqual([roomAsks().length, lineAsks().length], [0, 0])
  assert.equal(store.get(roomAtom)?.about, 'for bob')
})

test('answers that cross a sign in of another tab are not taken', async () => {
  await see('hidden')
  await drop()
  holds = /groups/
  who = 'bob'
  await see('visible')
  tellLogin('in')
  channels = { general: [lineOf(1), lineOf(2)], side: [lineOf(3)] }
  const answers = [roomAsks()[0]!, lineAsks()[0]!]
  for (const one of answers) await one.answer()
  assert.equal(store.get(roomAtom)?.about, 'for ann')
  assert.equal(store.get(roomOwedAtom), true)
})

test('a group left while hidden is not asked for on return', async () => {
  await see('hidden')
  await drop()
  leaveRoom()
  asks = []
  await see('visible')
  await pass(4_000)
  assert.equal(roomAsks().length, 0)
})

test('with a call open in the group, the hidden tab keeps the group fresh', async () => {
  store.set(voiceCallAtom, { ...store.get(voiceCallAtom), phase: 'connected', server, channel: 'talk' })
  await settle()
  asks = []
  await see('hidden')
  await drop()
  assert.equal(roomAsks().length, 1)
  assert.equal(lineAsks().length, 0)
})

const readable = (lines: string[]) => assert.deepEqual([covered(), texts()], [false, lines])

test('lines on screen stay readable when the network is lost before the catching up is answered', async () => {
  await see('hidden')
  for (let i = 0; i < 3; i++) await drop()
  holds = /groups/
  await see('visible')
  readable(['line 1', 'line 2'])
  await lose()
  readable(['line 1', 'line 2'])
  await pass(60_000)
  readable(['line 1', 'line 2'])
  holds = null
  channels.general!.push(lineOf(4))
  await regain()
  readable(['line 1', 'line 2', 'line 4'])
  assert.equal(store.get(roomOwedAtom), false)
})

test('lines on screen stay readable when the tab is shown without a network', async () => {
  await see('hidden')
  await drop()
  await lose()
  asks = []
  const seen: boolean[] = []
  const off = store.sub(chat().coveredAtom, () => seen.push(covered()))
  await see('visible')
  await pass(60_000)
  readable(['line 1', 'line 2'])
  asks = []
  await regain()
  off()
  assert.deepEqual(seen, [])
  assert.deepEqual([roomAsks().length, lineAsks().length], [1, 1])
})

test('a channel the server said is closed stays out of sight without a network', async () => {
  chat().showChannel('side')
  await see('hidden')
  await drop(() => delete channels.side)
  await lose()
  await see('visible')
  await pass(60_000)
  assert.equal(covered(), true)
  chat().showChannel('general')
  readable(['line 1', 'line 2'])
})

test('a private group the account was put out of stays out of sight without a network', async () => {
  isPublic = false
  await drop()
  await see('hidden')
  await drop(() => {
    kicked = true
    channels = {}
  })
  await lose()
  await see('visible')
  assert.equal(covered(), true)
})

test('a group the server refuses stays out of sight without a network', async () => {
  await see('hidden')
  await drop()
  await link(false)
  port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
  hear({ type: 'subbed', rev: ++rev, topics: [], refused: topics.filter((topic) => topic.startsWith('chat:')).map((topic) => ({ topic, error: 'not a server' })), evicted: [] })
  await settle()
  await lose()
  await see('visible')
  assert.equal(covered(), true)
})

test('a sign in in another tab without a network hides the lines of the first account until it is known who it is', async () => {
  followLogin()
  await see('hidden')
  await drop()
  await lose()
  await see('visible')
  readable(['line 1', 'line 2'])
  kept.set('login-mark', `${Date.now()}.other 0`)
  heard.dispatchEvent(new Event('storage'))
  await pass(60_000)
  assert.equal(covered(), true)
  offline = false
  await pass(60_000)
  assert.equal(store.get(viewerUnsureAtom), false)
  readable(['line 1', 'line 2'])
})

for (const next of ['bob', null, undefined])
  test(`without a network, nothing of the first account stays when the account becomes ${next === undefined ? 'unknown' : (next ?? 'nobody')}`, async () => {
    await see('hidden')
    await drop()
    await lose()
    await see('visible')
    who = next ?? null
    store.set(meAtom, next)
    leaveRoom()
    if (next !== undefined) enterRoom(server)
    await pass(60_000)
    assert.equal(store.get(roomAtom), null)
  })
