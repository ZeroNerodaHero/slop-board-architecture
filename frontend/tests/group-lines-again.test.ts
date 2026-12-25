import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const heard = new EventTarget()
const reports: string[] = []
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  innerHeight: 800,
  __BUILD__: 'b1',
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: (_: string, body: string) => reports.push(body) > 0 } })

type Said = { kind: string; topics?: string[] }
let topics: string[] = []
let rev = 0
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: Said) {
    if (msg.kind === 'set') topics = msg.topics ?? []
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })
function link(on: boolean) {
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
  if (on) hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
}

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const channelOf = (name: string, home = false) => ({ name, about: '', home })
const roomWith = (channels: object[]) => ({
  name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [], channels, roster: [], roster_next: null, holders: {}
})
const lineOf = (n: number, text = `line ${n}`) => ({ id: `${n}-0`, from: 'ann', text, at: n, verified: true, groups: [], avatar: null, images: [] })

const says = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const cut = (): Response => {
  throw new TypeError('failed to fetch')
}
const down = () => says(503, { error: 'down' })
const FAILURES: [string, () => Response][] = [
  ['a cut connection', cut],
  ['a 503', down],
  ['a 502 page', () => new Response('<html></html>', { status: 502 })],
  ['a 429', () => says(429, { error: 'slow down', retry_after: 1 })],
  ['a page that is not an answer', () => new Response('<html></html>')]
]

const LINES = { general: [lineOf(1), lineOf(2), lineOf(3)] }
let pages: Record<string, object[]> = LINES
let failure: (() => Response) | null = null
let roomFailure: (() => Response) | null = null
let roomChannels = [channelOf('general', true)]
let line: (() => void)[] | null = null
let asks: number[] = []

globalThis.fetch = (async (input: string) => {
  const path = String(input)
  if (/^\/api\/groups\/\w+\?/.test(path)) return roomFailure ? roomFailure() : says(200, roomWith(roomChannels))
  if (!path.includes('/messages')) return says(200, {})
  asks.push(Date.now())
  const failed = failure
  const said = JSON.stringify(pages)
  const waiting = line
  if (waiting) await new Promise<void>((go) => waiting.push(go))
  return failed ? failed() : new Response(said)
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, reloadLines, roomErrorAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const pass = async (ms: number) => {
  const step = ms > 60_000 ? 1_000 : 50
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left))
    await settle()
  }
}
const release = async (held: (() => void)[]) => {
  line = null
  for (const go of held) go()
  await settle()
}
const tell = async (type: string) => {
  heard.dispatchEvent(new Event(type))
  await pass(50)
}
const see = async (state: 'visible' | 'hidden') => {
  page.visibilityState = state
  page.dispatchEvent(new Event('visibilitychange'))
  await pass(50)
}

let server = ''
let rooms = 0
const chat = () => serverChat(server)
const texts = () => store.get(chat().linesAtom).map((said) => said.text)
const saysNothingYet = () => store.get(chat().loadedAtom) && store.get(chat().visibleLinesAtom).length === 0
async function enter(where = `club${++rooms}`) {
  server = where
  enterRoom(server)
  chat().showChannel('general')
  await settle()
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  store.set(meAtom, 'ann')
  page.visibilityState = 'visible'
  failure = null
  roomFailure = null
  roomChannels = [channelOf('general', true)]
  line = null
  pages = LINES
  asks = []
  reports.length = 0
})
afterEach(async () => {
  leaveRoom()
  await pass(1_000)
})

for (const [what, fails] of FAILURES)
  test(`${what} is not "nothing yet": the lines are asked for again and shown`, async () => {
    failure = fails
    await enter()
    assert.equal(asks.length, 1)
    assert.equal(saysNothingYet(), false)
    failure = null
    await pass(3_000)
    assert.deepEqual(texts(), ['line 1', 'line 2', 'line 3'])
    assert.equal(asks.length, 2)
    await pass(120_000)
    assert.equal(asks.length, 2)
  })

for (const status of [403, 404])
  test(`a ${status} is an answer: nothing is asked again`, async () => {
    failure = () => says(status, { error: 'no such group' })
    await enter()
    assert.equal(saysNothingYet(), true)
    await pass(120_000)
    await tell('focus')
    assert.equal(asks.length, 1)
  })

test('a channel with no lines still says so at once', async () => {
  pages = { general: [] }
  await enter()
  assert.equal(saysNothingYet(), true)
  await pass(120_000)
  assert.equal(asks.length, 1)
})

test('while the api stays down the asks thin out, differ from page to page and are reported once', async () => {
  failure = down
  const gaps: number[][] = []
  for (let i = 0; i < 2; i++) {
    asks = []
    await enter()
    await pass(5_000)
    await pass(295_000)
    assert.equal(saysNothingYet(), false)
    assert.ok(asks.length >= 8 && asks.length <= 18, `${asks.length} asks in five minutes`)
    gaps.push(asks.slice(1).map((at, n) => at - asks[n]!))
    leaveRoom()
    await pass(1_000)
  }
  for (const one of gaps) {
    assert.ok(one[0]! < 1_000)
    assert.ok(Math.max(...one) <= 31_000)
    assert.ok(one.at(-1)! > 20_000)
  }
  assert.notDeepEqual(gaps[0], gaps[1])
  assert.ok(reports.length <= 2, `${reports.length} reports`)
})

test('a hidden page stops asking and asks once when it is looked at again', async () => {
  failure = down
  await enter()
  await see('hidden')
  await pass(5_000)
  const before = asks.length
  await pass(600_000)
  link(false)
  link(true)
  await tell('online')
  assert.equal(asks.length, before)
  failure = null
  await see('visible')
  assert.equal(asks.length, before + 1)
  assert.deepEqual(texts(), ['line 1', 'line 2', 'line 3'])
})

for (const [what, back] of [
  ['the connection coming back', async () => (link(false), link(true), await pass(50))],
  ['the network coming back', () => tell('online')],
  ['the window getting the focus', () => tell('focus')]
] as const)
  test(`${what} asks without waiting for the turn`, async () => {
    failure = down
    await enter()
    await pass(120_000)
    for (let i = 0; i < 80 && (Date.now() - asks.at(-1)! < 3_000 || Date.now() - asks.at(-1)! > 10_000); i++) await pass(500)
    failure = null
    const before = asks.length
    await back()
    assert.ok(asks.length > before)
    assert.deepEqual(texts(), ['line 1', 'line 2', 'line 3'])
  })

test('coming back over and over does not ask over and over', async () => {
  failure = down
  await enter()
  await pass(60_000)
  const before = asks.length
  for (let i = 0; i < 40; i++) await tell('focus')
  assert.ok(asks.length - before <= 3, `${asks.length - before} asks in two seconds`)
})

test('a refusal is left alone for as long as it says', async () => {
  failure = () => says(429, { error: 'slow down', retry_after: 40 })
  await enter()
  await pass(10_000)
  await tell('focus')
  await pass(29_000)
  assert.equal(asks.length, 1)
  failure = null
  await pass(3_000)
  assert.equal(asks.length, 2)
  assert.deepEqual(texts(), ['line 1', 'line 2', 'line 3'])
})

test('a group that was left is not asked about again', async () => {
  failure = down
  await enter()
  leaveRoom()
  asks = []
  await pass(120_000)
  await tell('focus')
  assert.equal(asks.length, 0)
})

test('a page whose group did not load either stops asking for lines nobody can see', async () => {
  failure = down
  roomFailure = down
  await enter()
  assert.notEqual(store.get(roomErrorAtom), '')
  await pass(300_000)
  assert.equal(asks.length, 1)
})

test('the group and its lines both fail once: both are asked for once more and shown', async () => {
  failure = down
  roomFailure = down
  await enter()
  failure = null
  roomFailure = null
  await pass(3_000)
  assert.equal(store.get(roomErrorAtom), '')
  assert.deepEqual(texts(), ['line 1', 'line 2', 'line 3'])
  await pass(120_000)
  assert.equal(asks.length, 2)
})

test('a line said while the lines are missing stays, and the older ones land above it', async () => {
  failure = down
  await enter()
  await pass(50)
  hear({ type: 'message', topic: `chat:${server}/general`, ...lineOf(4) })
  assert.deepEqual(texts(), ['line 4'])
  link(false)
  await pass(200)
  pages = { general: [...LINES.general, lineOf(4)] }
  failure = null
  link(true)
  await pass(5_000)
  assert.deepEqual(texts(), ['line 1', 'line 2', 'line 3', 'line 4'])
})

test('an ask for a new channel that fails is made again', async () => {
  await enter()
  failure = down
  pages = { ...LINES, side: [lineOf(5)] }
  reloadLines()
  await settle()
  assert.deepEqual(texts(), ['line 1', 'line 2', 'line 3'])
  failure = null
  await pass(1_000)
  chat().showChannel('side')
  assert.deepEqual(texts(), ['line 5'])
})

const SWITCHES: [string, string | null, string | null][] = [
  ['signing out', 'ann', null],
  ['signing in', null, 'ann'],
  ['switching accounts', 'ann', 'bob']
]
const only = (who: string | null) => ({ general: [lineOf(who === 'ann' ? 1 : who === 'bob' ? 2 : 3, `for ${who}`)] })
async function change(to: string | null, fails: boolean) {
  const here = server
  store.set(meAtom, to)
  pages = only(to)
  failure = fails ? down : null
  leaveRoom()
  await enter(here)
}

for (const [what, from, to] of SWITCHES) {
  test(`${what} while a failed ask waits its turn: only the new account's lines show`, async () => {
    store.set(meAtom, from)
    pages = only(from)
    failure = down
    await enter()
    await change(to, false)
    await pass(120_000)
    assert.deepEqual(texts(), [`for ${to}`])
    assert.equal(asks.length, 2)
  })

  test(`${what} while the second ask is running: its answer is dropped, also when the new ask fails`, async () => {
    store.set(meAtom, from)
    pages = only(from)
    failure = down
    await enter()
    failure = null
    const held: (() => void)[] = (line = [])
    await pass(1_000)
    assert.equal(held.length, 1)
    line = null
    await change(to, true)
    await release(held)
    assert.deepEqual(texts(), [])
    assert.equal(saysNothingYet(), false)
    failure = null
    await pass(3_000)
    assert.deepEqual(texts(), [`for ${to}`])
  })

  test(`${what}: an answer that lands before the page has turned over is dropped`, async () => {
    store.set(meAtom, from)
    pages = only(from)
    failure = down
    await enter()
    failure = null
    const held: (() => void)[] = (line = [])
    await pass(1_000)
    store.set(meAtom, to)
    await release(held)
    assert.deepEqual(texts(), [])
    await change(to, false)
    assert.deepEqual(texts(), [`for ${to}`])
  })
}
