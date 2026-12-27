import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {} } }),
  innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  __BUILD__: 'b1',
  location: new URL('http://local/'),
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
const phase = (on: boolean) => port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
const subbed = () => hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })

interface Ask { path: string; query: URLSearchParams; status: number; size: number; who: string | null; answer: () => void; fail: () => void }
let asks: Ask[] = []
let hold = false
let holdPast = false
let noList = false
let refuse = false
let who: string | null = 'ann'
let words = (id: number) => `line ${id}`
let lines: { id: number; reactions?: Frame[]; embed?: Frame }[] = []
let hides: { done: () => void; fail: () => void }[] = []
let pins: number[] = []
let others: Record<string, typeof lines> = {}
let tags = true
let keptFrom: number | null = 0
const lineOf = ({ id, reactions = [], embed }: (typeof lines)[number]) => ({ id: `${id}-0`, from: 'bob', text: words(id), at: id, verified: true, groups: [], avatar: null, images: [], reactions, ...(embed ? { embed } : {}) })
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }

const LINES = 100
const pagesOf = (limit: number) => Object.fromEntries(Object.entries({ general: lines, ...others }).map(([name, all]) => [name, all.slice(-limit).map(lineOf)]))
const tagOf = (limit: number) => `${limit}-${createHash('sha256').update(JSON.stringify(pagesOf(limit))).digest('hex')}`
const linesTo = (query: URLSearchParams): [string | null, ResponseInit] => {
  const seen = query.get('seen')
  if (tags && seen && tagOf(Number.parseInt(seen)) === seen) return [null, { status: 204 }]
  const limit = Number(query.get('limit') ?? LINES)
  return [JSON.stringify(pagesOf(limit)), { headers: tags ? { 'x-lines-tag': tagOf(limit) } : {} }]
}

const answerTo = (path: string): unknown => {
  if (path.endsWith('/pins')) return { pins: pins.map((id) => ({ ...lineOf({ id }), pinned_by: 'bob', pinned_at: id })) }
  if (path === '/api/me') return { name: who }
  if (/^\/api\/groups\/\w+$/.test(path))
    return {
      name: path.split('/')[3], badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: PERMS, roles: [], channels: ['general', ...Object.keys(others)].map((name) => ({ name, about: '', home: name === 'general' })), roster: [], roster_next: null, holders: {}, pins: { general: pins.map((id) => `${id}-0`) }
    }
  return []
}

const history = new Map<string, number[]>()
const kept = (channel: string) => [...(history.get(channel) ?? []).map((id) => ({ id })), ...(channel === 'general' ? lines : (others[channel] ?? []))]
const pastTo = (path: string, query: URLSearchParams): [string, ResponseInit] => {
  if (noList) return ['{}', {}]
  const [, , , channel, what, around] = path.split('/')
  const all = kept(channel!)
  if (what === 'around') {
    const at = all.findIndex((line) => line.id === Number.parseInt(around!))
    return [JSON.stringify({ lines: all.slice(Math.max(0, at - 40), at + 41).map(lineOf) }), {}]
  }
  if (!query.has('id')) return [JSON.stringify({ lines: all.slice(-50).map(lineOf) }), {}]
  const [ms, seq] = query.get('id')!.split('-').map(Number)
  return [JSON.stringify({ lines: all.filter(({ id }) => id < ms! || (id === ms && seq! > 0)).slice(-50).map(lineOf), ...(keptFrom === null ? {} : { kept_from: `${keptFrom}-0` }) }), {}]
}

globalThis.fetch = ((input: string | URL | Request, asked?: RequestInit) => {
  const { pathname: path, searchParams: query } = new URL(String(input), 'http://local')
  if (refuse && asked?.method === 'DELETE') return Promise.resolve(Response.json({ error: 'no' }, { status: 500 }))
  if (path.endsWith('/embed/hide')) return new Promise<Response>((done) => hides.push({ done: () => done(new Response(null, { status: 204 })), fail: () => done(Response.json({ error: 'no' }, { status: 500 })) }))
  const [said, init] = path.endsWith('/messages') ? linesTo(query) : path.startsWith('/chat/') ? pastTo(path, query) : [JSON.stringify(answerTo(path)), {}]
  return new Promise<Response>((done, fail) => {
    const ask = { path, query, status: init.status ?? 200, size: said?.length ?? 0, who, answer: () => done(new Response(said, init)), fail: () => fail(new TypeError('Failed to fetch')) }
    asks.push(ask)
    if (path.startsWith('/chat/') ? !holdPast : !hold || !path.endsWith('/messages')) ask.answer()
  })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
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

let server = ''
let made = 0
const chat = () => serverChat(server)
const shown = () => store.get(chat().linesAtom).map((line) => Number.parseInt(line.id))
const lineAsks = () => asks.filter((ask) => ask.path.endsWith('/messages'))
const enter = async () => {
  enterRoom(server)
  chat().showChannel('general')
  await settle()
}
const link = async (on = true) => {
  phase(on)
  if (on) subbed()
  await settle()
}
const without = (id: number) => (lines = lines.filter((line) => line.id !== id))

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()

beforeEach(() => {
  phase(false)
  server = `first${++made}`
  who = 'ann'
  store.set(meAtom, 'ann')
  words = (id) => `line ${id}`
  lines = [{ id: 1 }, { id: 2 }, { id: 3 }]
  pins = []
  others = {}
  tags = true
  hold = false
  holdPast = false
  noList = false
  refuse = false
  keptFrom = 0
  history.clear()
  hides = []
  asks = []
})
afterEach(async () => {
  leaveRoom()
  await pass(6_000)
})

const many = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i }))
const ids = (from: number, to: number) => many(from, to).map(({ id }) => id)
const pastAsks = () => asks.filter((ask) => ask.path.startsWith('/chat/'))
const drop = () => link(false)

test('the oldest line of a short channel, deleted before the connection, goes away', async () => {
  await enter()
  without(1)
  await link()
  assert.deepEqual(shown(), [2, 3])
  await pass(60_000)
  assert.deepEqual([lineAsks().length, pastAsks().length], [2, 2])
})

test('every line of a channel, deleted before the connection, goes away', async () => {
  await enter()
  lines = []
  await link()
  assert.deepEqual(shown(), [])
})

test('the oldest line and every line deleted in channels opened later are gone when they open', async () => {
  others = { side: many(10, 12), last: many(20, 22) }
  await enter()
  others = { side: many(11, 12), last: [] }
  await link()
  chat().showChannel('side')
  assert.deepEqual(shown(), [11, 12])
  chat().showChannel('last')
  assert.deepEqual(shown(), [])
})

test('the only line of a channel, deleted while the connection was down, goes away', async () => {
  lines = many(1, 1)
  await enter()
  await link()
  await drop()
  lines = []
  await link()
  assert.deepEqual(shown(), [])
})

test('a deleted line that new ones pushed off the newest hundred goes away once the reader scrolls up', async () => {
  lines = many(1, 100)
  await enter()
  lines = many(1, 160)
  without(40)
  await link()
  assert.equal(shown().at(-1), 160)
  chat().setFollowing(false)
  await settle()
  assert.deepEqual(shown(), ids(28, 160).filter((id) => id !== 40))
})

for (const when of ['before the connection', 'while it was down'])
  test(`a line deleted ${when} goes away from a view jumped to an old line`, async () => {
    lines = many(1, 260)
    await enter()
    if (when !== 'before the connection') await link()
    await chat().openLine('20-0')
    if (when !== 'before the connection') await drop()
    without(20)
    without(3)
    await link()
    assert.deepEqual(shown(), ids(1, 60).filter((id) => id !== 20 && id !== 3))
    chat().backToLatest()
    await settle()
    assert.deepEqual(shown(), ids(211, 260))
  })

test('older lines read by scrolling up: the deleted ones go after a drop, every other one stays', async () => {
  lines = many(1, 300)
  await enter()
  await link()
  chat().setFollowing(false)
  for (let i = 0; i < 4; i++) await chat().loadOlder()
  assert.equal(shown()[0], 28)
  await drop()
  for (const id of [28, 90, 200, 299]) without(id)
  await link()
  assert.deepEqual(shown(), ids(29, 300).filter((id) => ![90, 200, 299].includes(id)))
})

for (const empty of [true, false])
  test(`lines only the long history still has stay when the short one is ${empty ? 'empty' : 'new'}`, async () => {
    lines = many(1, 60)
    await enter()
    await link()
    await drop()
    history.set('general', ids(1, empty ? 60 : 57).filter((id) => id !== 7))
    lines = empty ? [] : many(58, 62)
    await link()
    assert.deepEqual(shown(), ids(1, empty ? 60 : 62).filter((id) => id !== 7))
  })

test('lines that fell out of what the server keeps stay under a reader, and a deleted one it still keeps goes', async () => {
  lines = many(1, 500)
  await enter()
  await link()
  chat().setFollowing(false)
  for (let i = 0; i < 8; i++) await chat().loadOlder()
  assert.equal(shown()[0], 28)
  await drop()
  lines = many(121, 620)
  without(130)
  keptFrom = 121
  asks = []
  await link()
  assert.deepEqual(shown(), ids(28, 327).filter((id) => id !== 130))
  await pass(60_000)
  assert.ok(pastAsks().length <= 9, `${pastAsks().length} asks`)
})

test('once nothing the server keeps is left to check, no older line is asked about', async () => {
  lines = many(1, 300)
  await enter()
  await link()
  chat().setFollowing(false)
  for (let i = 0; i < 4; i++) await chat().loadOlder()
  await drop()
  lines = many(171, 300)
  keptFrom = 171
  asks = []
  await link()
  await pass(60_000)
  assert.deepEqual(shown(), ids(28, 227))
  assert.equal(pastAsks().length, 1)
})

for (const said of [0, 1])
  test(`lines stay when all of them ran out while the link was down${said ? ' and one new line was said to a reader further up' : ''}`, async () => {
    lines = many(1, 30)
    await enter()
    await link()
    if (said) chat().setFollowing(false)
    await drop()
    lines = said ? many(900, 900) : []
    keptFrom = said ? 800 : null
    await link()
    await pass(60_000)
    assert.deepEqual(shown(), ids(1, 30))
    assert.equal(pastAsks().length, 1)
    chat().backToLatest()
    await settle()
    assert.equal(shown().at(-1), said ? 900 : 30)
  })

test('an answer that does not say what is kept takes off only a line with an older one beside it', async () => {
  lines = many(1, 40)
  await enter()
  await link()
  await chat().openLine('20-0')
  await drop()
  keptFrom = null
  without(1)
  without(20)
  await link()
  await pass(60_000)
  assert.deepEqual(shown(), ids(1, 40).filter((id) => id !== 20))
})

test('without word of what is kept, a deleted line further back than one answer still goes', async () => {
  lines = many(1, 300)
  await enter()
  await link()
  chat().setFollowing(false)
  for (let i = 0; i < 4; i++) await chat().loadOlder()
  await drop()
  keptFrom = null
  for (const id of [90, 180]) without(id)
  await link()
  await pass(60_000)
  assert.deepEqual(shown(), ids(28, 229).filter((id) => id !== 90 && id !== 180))
})

for (const up of [false, true])
  test(`a load with nothing deleted asks ${up ? 'once more for the older lines loaded before the connection' : 'for nothing more, in quiet, short and full channels'}`, async () => {
    history.set('general', ids(1, 60))
    lines = many(61, 63)
    others = { side: many(100, 199), last: [], few: many(300, 304) }
    await enter()
    if (up) await chat().loadOlder()
    await link()
    await pass(60_000)
    assert.equal(shown().length, up ? 53 : 3)
    assert.deepEqual([lineAsks().length, pastAsks().length], [2, up ? 2 : 0])
  })

test('a reader at the bottom of a long channel asks for no old line after a drop', async () => {
  lines = many(1, 300)
  await enter()
  await link()
  await chat().loadOlder()
  chat().setFollowing(true)
  const before = pastAsks().length
  await drop()
  await link()
  await pass(60_000)
  assert.equal(pastAsks().length, before)
  assert.equal(shown()[0], 178)
})

test('a check of old lines that fails removes nothing and is made again', async () => {
  await enter()
  without(1)
  holdPast = true
  await link()
  pastAsks()[0]!.fail()
  await settle()
  assert.deepEqual(shown(), [1, 2, 3])
  holdPast = false
  await pass(40_000)
  assert.deepEqual(shown(), [2, 3])
})

test('lines that come or are sent while old lines are checked stay', async () => {
  await enter()
  without(1)
  holdPast = true
  await link()
  hear({ type: 'message', topic: `chat:${server}/general`, ...lineOf({ id: 4 }) })
  store.set(chat().pendingAtom, [{ ...lineOf({ id: 5 }), id: 'mine', pending: true } as never])
  for (const at of [0, 1]) {
    pastAsks()[at]!.answer()
    await settle()
  }
  assert.deepEqual(store.get(chat().visibleLinesAtom).map((line) => line.id), ['2-0', '3-0', '4-0', 'mine'])
  store.set(chat().pendingAtom, [])
})

test('after a drop only the open channel asks about its old lines, once, and another one when it opens', async () => {
  const names = ['a', 'b', 'c', 'd']
  for (const name of ['general', ...names]) history.set(name, ids(1, 20))
  lines = many(21, 23)
  others = Object.fromEntries(names.map((name) => [name, many(21, 23)]))
  await enter()
  for (const name of [...names, 'general']) {
    chat().showChannel(name)
    await settle()
    await chat().loadOlder()
    assert.equal(shown().length, 23)
  }
  await link()
  asks = []
  await drop()
  history.set('b', ids(2, 20))
  await link()
  await pass(60_000)
  assert.deepEqual(pastAsks().map((ask) => ask.path.split('/')[3]), ['general'])
  assert.deepEqual(shown(), ids(1, 23))
  chat().showChannel('b')
  await settle()
  assert.deepEqual(shown(), ids(2, 23))
  assert.deepEqual(pastAsks().map((ask) => ask.path.split('/')[3]), ['general', 'b', 'b'])
})

test('a check answered without any list of lines removes nothing', async () => {
  await enter()
  without(1)
  noList = true
  await link()
  await pass(20_000)
  assert.ok(pastAsks().length >= 2)
  assert.deepEqual(shown(), [1, 2, 3])
  noList = false
  await pass(60_000)
  assert.deepEqual(shown(), [2, 3])
})

test('one answer that lacks lines which are still there removes none of them', async () => {
  lines = many(1, 40)
  await enter()
  lines = many(5, 40)
  await link(false)
  phase(true)
  lines = []
  holdPast = true
  subbed()
  await settle()
  lines = many(1, 40)
  pastAsks()[0]!.answer()
  await settle()
  assert.equal(pastAsks().length, 2)
  pastAsks()[1]!.answer()
  await settle()
  assert.deepEqual(shown(), ids(1, 40))
})

test('a channel renamed while its old lines are checked is checked under its new name', async () => {
  others = { side: many(10, 12) }
  await enter()
  others = { side: many(11, 12) }
  holdPast = true
  await link()
  assert.match(pastAsks()[0]!.path, /\/side\/before$/)
  others = { den: others.side! }
  chat().moveChannelLines('side', 'den')
  holdPast = false
  pastAsks()[0]!.answer()
  await settle()
  chat().showChannel('den')
  assert.deepEqual(shown(), [11, 12])
})

for (const [what, next] of [['switching accounts', 'cat'], ['signing out', null]] as const)
  for (const fails of [false, true])
    test(`${what} while old lines are checked, and the check ${fails ? 'fails' : 'answers'}: the next viewer's lines are left alone`, async () => {
      await enter()
      without(1)
      holdPast = true
      await link()
      const [old] = pastAsks()
      leaveRoom()
      who = next
      store.set(meAtom, next)
      lines = many(1, 3)
      await enter()
      if (fails) old!.fail()
      else old!.answer()
      await settle()
      holdPast = false
      await pass(40_000)
      assert.deepEqual(shown(), [1, 2, 3])
      assert.equal(pastAsks().length, 1)
    })

const gone = (id: number) => {
  without(id)
  history.set('general', (history.get('general') ?? []).filter((one) => one !== id))
}
const hearGone = (id: number) => {
  gone(id)
  hear({ type: 'delete', topic: `chat:${server}/general`, id: `${id}-0` })
}
const readUp = async () => {
  history.set('general', ids(1, 160))
  lines = many(161, 260)
  await enter()
  chat().setFollowing(false)
}

test('older lines loaded before the first connection: one deleted in that moment goes, every other one stays', async () => {
  await readUp()
  await chat().loadOlder()
  await chat().loadOlder()
  assert.equal(shown()[0], 88)
  for (const id of [88, 140]) gone(id)
  asks = []
  await link()
  await pass(60_000)
  assert.deepEqual(shown(), ids(89, 260).filter((id) => id !== 140))
  assert.ok(pastAsks().length <= 5, `${pastAsks().length} asks`)
})

test('older lines loaded before the first connection to a reader now at the bottom are asked about once they scroll up', async () => {
  await readUp()
  await chat().loadOlder()
  chat().setFollowing(true)
  gone(140)
  asks = []
  await link()
  assert.equal(pastAsks().length, 0)
  chat().setFollowing(false)
  await settle()
  assert.deepEqual(shown(), ids(138, 260).filter((id) => id !== 140))
})

for (const when of ['before', 'after'])
  test(`older lines asked for before the first connection land ${when} the check it makes: they show at once, and one deleted in between goes`, async () => {
    await readUp()
    holdPast = true
    const load = chat().loadOlder()
    await settle()
    gone(140)
    hold = true
    await link()
    const check = async () => {
      hold = false
      lineAsks().at(-1)!.answer()
      await settle()
    }
    if (when === 'after') await check()
    holdPast = false
    pastAsks()[0]!.answer()
    await load
    assert.equal(shown()[0], 138)
    if (when === 'before') await check()
    await pass(60_000)
    assert.deepEqual(shown(), ids(138, 260).filter((id) => id !== 140))
    assert.ok(pastAsks().length <= 5, `${pastAsks().length} asks`)
  })

for (const [what, taken] of [['the oldest line', [188]], ['the three oldest lines', [188, 189, 190]], ['a line further down', [200]]] as const)
  for (const own of [false, true])
    test(`${what} deleted ${own ? 'by the reader' : 'by somebody'} while older ones load: the older ones still come, without another ask`, async () => {
      await readUp()
      await link()
      holdPast = true
      asks = []
      const load = chat().loadOlder()
      await settle()
      for (const id of taken) {
        if (own) chat().deleteOwn(store.get(chat().linesAtom).find((line) => line.id === `${id}-0`)!)
        else hearGone(id)
      }
      pastAsks()[0]!.answer()
      await load
      assert.deepEqual(shown(), ids(138, 260).filter((id) => !taken.some((one) => one === id)))
      assert.equal(pastAsks().length, 1)
      assert.equal(chat().takeScrollPlan(), 'keep')
    })

test('every line deleted while older ones load: the older ones still come', async () => {
  history.set('general', ids(1, 60))
  lines = many(61, 63)
  await enter()
  await link()
  holdPast = true
  const load = chat().loadOlder()
  await settle()
  const [ask] = pastAsks()
  for (const id of [62, 61, 63]) hearGone(id)
  ask!.answer()
  await load
  assert.deepEqual(shown(), ids(11, 60))
})

test('the oldest line, taken off by the reader while older ones load and refused by the server, comes back in its place', async () => {
  await readUp()
  await link()
  holdPast = true
  asks = []
  const load = chat().loadOlder()
  await settle()
  refuse = true
  const oldest = store.get(chat().linesAtom)[0]!
  chat().deleteOwn(oldest)
  pastAsks()[0]!.answer()
  await load
  await pass(1_000)
  assert.deepEqual(shown(), ids(138, 260))
})

test('older lines that come after the list was cut or left and opened again are not put above a hole', async () => {
  await readUp()
  await link()
  holdPast = true
  asks = []
  const first = chat().loadOlder()
  await settle()
  chat().showChannel('side')
  chat().setFollowing(true)
  for (let id = 261; id <= 700; id++) hear({ type: 'message', topic: `chat:${server}/general`, ...lineOf({ id }) })
  lines = many(161, 700)
  chat().showChannel('general')
  chat().setFollowing(false)
  const from = shown()[0]!
  assert.ok(from > 188)
  const second = chat().loadOlder()
  await settle()
  hearGone(from)
  pastAsks()[0]!.answer()
  await first
  assert.equal(shown()[0], from + 1)
  pastAsks()[1]!.answer()
  await second
  assert.deepEqual(shown(), ids(from - 50, 700).filter((id) => id !== from))
})

for (const [what, next] of [['switching accounts', 'cat'], ['signing out', null], ['signing in', 'dan']] as const)
  for (const fails of [false, true])
    test(`${what} while older lines loaded before the first connection are checked, and the check ${fails ? 'fails' : 'answers'}: nothing of it reaches the next viewer`, async () => {
      if (what === 'signing in') {
        who = null
        store.set(meAtom, null)
      }
      await readUp()
      await chat().loadOlder()
      gone(140)
      holdPast = true
      asks = []
      await link()
      const [old] = pastAsks()
      leaveRoom()
      who = next
      store.set(meAtom, next)
      words = (id) => `for ${next}: ${id}`
      await enter()
      const seen = store.get(chat().linesAtom)
      if (fails) old!.fail()
      else old!.answer()
      await settle()
      assert.deepEqual(store.get(chat().linesAtom), seen)
      assert.equal(seen.at(-1)!.text, `for ${next}: 260`)
      assert.equal(store.get(chat().noticeAtom), null)
      holdPast = false
      await pass(40_000)
      assert.ok(pastAsks().slice(1).every((ask) => ask.who === next))
    })

for (const [what, next] of [['switching accounts', 'cat'], ['signing out', null], ['signing in', 'dan']] as const)
  for (const fails of [false, true])
    test(`${what} while older lines load and their oldest line is deleted, and the load ${fails ? 'fails' : 'answers'}: the next viewer sees only their own`, async () => {
      if (what === 'signing in') {
        who = null
        store.set(meAtom, null)
      }
      await readUp()
      await link()
      holdPast = true
      asks = []
      const load = chat().loadOlder()
      await settle()
      hearGone(188)
      const [old] = pastAsks()
      leaveRoom()
      who = next
      store.set(meAtom, next)
      words = (id) => `for ${next}: ${id}`
      await enter()
      if (fails) old!.fail()
      else old!.answer()
      await load
      await settle()
      const mine = () => store.get(chat().linesAtom).every((line) => line.text.startsWith(`for ${next}: `))
      assert.ok(shown()[0]! > 180)
      assert.ok(mine())
      assert.equal(store.get(chat().noticeAtom), null)
      holdPast = false
      await chat().loadOlder()
      await pass(10_000)
      assert.ok(shown()[0]! < 150)
      assert.ok(mine())
    })

const wornBy = (id: number) => Object.fromEntries((store.get(chat().linesAtom).find((line) => line.id === `${id}-0`)?.reactions ?? []).map((one) => [one.emoji, one.who]))
const give = (id: number, given: Record<string, string[]>, of = lines) =>
  of.map((line) => (line.id === id ? { id, reactions: Object.entries(given).map(([emoji, names]) => ({ emoji, count: names.length, who: names, ...(who && names.includes(who) ? { me: true } : {}) })) } : line))
const hearReact = (id: number, emoji: string, name: string, on: boolean, channel = 'general') => hear({ type: 'react', topic: `chat:${server}/${channel}`, id: `${id}-0`, emoji, who: name, on })
const readTwoPagesUp = async () => {
  await enter()
  await link()
  chat().setFollowing(false)
  await chat().loadOlder()
  await chat().loadOlder()
  assert.deepEqual(shown(), ids(128, 300))
  asks = []
}

for (const at of [290, 200, 150, 128])
  test(`reactions given to and taken off line ${at} of 300 while the connection was down show once it is back, without another ask`, async () => {
    lines = give(at, { up: ['bob', 'cy'], fire: ['dan'] }, many(1, 300))
    await readTwoPagesUp()
    assert.deepEqual(wornBy(at), { up: ['bob', 'cy'], fire: ['dan'] })
    await drop()
    lines = give(at, { up: ['cy'], wave: ['eve'] })
    await link()
    await pass(60_000)
    assert.deepEqual(wornBy(at), { up: ['cy'], wave: ['eve'] })
    assert.deepEqual(shown(), ids(128, 300))
    assert.deepEqual(pastAsks().map((ask) => ask.query.get('id')), ['200-1', '150-1'])
  })

test('a reaction given to an old line somebody jumped to while the connection was down shows once it is back', async () => {
  lines = many(1, 300)
  await enter()
  await link()
  await chat().openLine('20-0')
  await drop()
  lines = give(20, { up: ['bob'] })
  await link()
  assert.deepEqual(wornBy(20), { up: ['bob'] })
})

test('a reaction missed on an old line of a channel shows once the reader at its end scrolls up', async () => {
  lines = many(1, 300)
  await readTwoPagesUp()
  chat().setFollowing(true)
  await drop()
  lines = give(150, { up: ['bob'] })
  await link()
  assert.equal(pastAsks().length, 0)
  chat().setFollowing(false)
  await settle()
  assert.deepEqual(wornBy(150), { up: ['bob'] })
})

test('reactions heard while old lines are checked are kept, given and taken off', async () => {
  lines = give(150, { up: ['bob', 'cy'], fire: ['dan'] }, many(1, 300))
  await readTwoPagesUp()
  await drop()
  lines = give(150, { up: ['bob', 'cy', 'eve'], fire: ['dan'] })
  holdPast = true
  await link()
  pastAsks()[0]!.answer()
  await settle()
  hearReact(150, 'up', 'bob', false)
  hearReact(150, 'fire', 'dan', false)
  hearReact(150, 'wave', 'cy', true)
  pastAsks()[1]!.answer()
  await settle()
  assert.deepEqual(wornBy(150), { up: ['cy', 'eve'], wave: ['cy'] })
})

for (const on of [true, false])
  for (const first of ['answer', 'press'])
    test(`a reaction the reader ${on ? 'gives' : 'takes off'} while old lines are checked is right when the ${first} lands first`, async () => {
      const mine = { up: ['ann'] }
      lines = give(150, on ? {} : mine, many(1, 300))
      await readTwoPagesUp()
      await drop()
      holdPast = true
      await link()
      pastAsks()[0]!.answer()
      await settle()
      chat().react(store.get(chat().linesAtom).find((line) => line.id === '150-0')!, 'up')
      if (first === 'press') hearReact(150, 'up', 'ann', on)
      pastAsks()[1]!.answer()
      await settle()
      if (first === 'answer') hearReact(150, 'up', 'ann', on)
      assert.deepEqual(wornBy(150), on ? mine : {})
    })

test('reactions of an old page reach only the channel it was asked for, also when another one is open by then', async () => {
  lines = many(1, 300)
  others = { side: many(1, 200) }
  await readTwoPagesUp()
  await drop()
  lines = give(190, { up: ['bob'] })
  holdPast = true
  await link()
  chat().showChannel('side')
  chat().setFollowing(false)
  pastAsks()[0]!.answer()
  await settle()
  assert.ok(shown().includes(190))
  assert.deepEqual(wornBy(190), {})
  holdPast = false
  chat().showChannel('general')
  chat().setFollowing(false)
  while (!shown().includes(190)) await chat().loadOlder()
  assert.deepEqual(wornBy(190), { up: ['bob'] })
})

test('a channel renamed while its old lines are checked gets the missed reactions under its new name', async () => {
  lines = many(1, 300)
  await readTwoPagesUp()
  await drop()
  lines = give(190, { up: ['bob'] })
  holdPast = true
  await link()
  others = { den: lines }
  lines = give(190, { fire: ['cy'] }, many(1, 300))
  chat().moveChannelLines('general', 'den')
  holdPast = false
  pastAsks()[0]!.answer()
  await settle()
  assert.deepEqual(wornBy(190), { up: ['bob'] })
  assert.match(pastAsks()[1]!.path, /\/den\/before$/)
})

test('an old page asked for before the connection was lost a second time does not stand for what was missed then', async () => {
  lines = many(1, 300)
  await readTwoPagesUp()
  await drop()
  holdPast = true
  await link()
  await drop()
  lines = give(190, { up: ['bob'] })
  chat().setFollowing(true)
  await link()
  holdPast = false
  pastAsks()[0]!.answer()
  await settle()
  chat().setFollowing(false)
  await settle()
  assert.deepEqual(wornBy(190), { up: ['bob'] })
})

test('old lines let go while they are checked stay away, and the held ones get their reactions', async () => {
  lines = many(1, 300)
  await readTwoPagesUp()
  await drop()
  lines = give(200, { up: ['bob'] }, give(160, { up: ['bob'] }))
  holdPast = true
  await link()
  const cut = store.get(chat().linesAtom).filter((line) => Number.parseInt(line.id) > 180)
  store.set(chat().linesAtom, cut)
  pastAsks()[0]!.answer()
  await settle()
  assert.deepEqual(shown(), ids(181, 300))
  assert.deepEqual(wornBy(200), { up: ['bob'] })
})

for (const [what, next] of [['switching accounts', 'cat'], ['signing out', null], ['signing in', 'dan']] as const)
  for (const fails of [false, true])
    test(`${what} while missed reactions are asked for, and the ask ${fails ? 'fails' : 'answers'}: the next viewer never sees that answer`, async () => {
      if (what === 'signing in') {
        who = null
        store.set(meAtom, null)
      }
      lines = many(1, 300)
      await readTwoPagesUp()
      await drop()
      lines = give(190, { up: ['ann'] })
      holdPast = true
      await link()
      const [old] = pastAsks()
      leaveRoom()
      who = next
      store.set(meAtom, next)
      lines = give(190, { fire: ['cat', 'dan'] }, many(1, 300))
      await enter()
      if (fails) old!.fail()
      else old!.answer()
      await settle()
      assert.deepEqual(wornBy(190).up, undefined)
      holdPast = false
      await pass(40_000)
      chat().setFollowing(false)
      await settle()
      assert.ok(pastAsks().slice(1).every((ask) => ask.who === next))
      while (!shown().includes(190)) await chat().loadOlder()
      assert.deepEqual(wornBy(190), { fire: ['cat', 'dan'] })
    })

test('an answer that lands between two accounts, before the page has turned over, is asked for again', async () => {
  lines = many(1, 300)
  await readTwoPagesUp()
  await drop()
  lines = give(190, { up: ['ann'] })
  holdPast = true
  await link()
  who = null
  store.set(meAtom, undefined)
  lines = give(190, { fire: ['cat'] }, many(1, 300))
  holdPast = false
  pastAsks()[0]!.answer()
  await settle()
  assert.deepEqual(wornBy(190), { fire: ['cat'] })
})

const card = (title: string) => ({ url: 'https://a.example/page', title })
const cardOn = (id: number) => lineAt(id)?.embed?.title ?? null
const lineAt = (id: number) => store.get(chat().linesAtom).find((line) => line.id === `${id}-0`)
const withCard = (id: number, title: string | null, of = lines) => of.map(({ embed, ...line }) => (line.id === id ? { ...line, ...(title ? { embed: card(title) } : {}) } : { ...line, ...(embed ? { embed } : {}) }))
const hearCard = (id: number, title: string | null) => hear({ type: 'embed', topic: `chat:${server}/general`, id: `${id}-0`, embed: title ? card(title) : null })

for (const at of [290, 200, 150, 128])
  for (const said of [false, true])
    test(`a link preview made or taken away on line ${at} of 300 while the connection was down${said ? ', and a new line said,' : ''} is right once it is back, without another ask`, async () => {
      lines = withCard(at + 1, 'old', many(1, 300))
      await readTwoPagesUp()
      assert.deepEqual([cardOn(at), cardOn(at + 1)], [null, 'old'])
      await drop()
      lines = give(at, { up: ['bob'] }, withCard(at + 1, null))
      lines = withCard(at, 'new')
      if (said) lines = [...lines, { id: 301 }]
      await link()
      await pass(60_000)
      assert.deepEqual([cardOn(at), cardOn(at + 1)], ['new', null])
      assert.deepEqual(wornBy(at), { up: ['bob'] })
      assert.deepEqual(pastAsks().map((ask) => ask.query.get('id')), said ? ['201-1', '151-1'] : ['200-1', '150-1'])
      assert.equal(lineAsks().length, 1)
    })

const upTo = async (id: number) => {
  if (id > 200) return void lineAsks().at(-1)!.answer()
  hold = false
  lineAsks().at(-1)!.answer()
  await settle()
  pastAsks()[0]!.answer()
}

for (const at of [290, 190])
  test(`a preview heard on line ${at} while the answer is on its way stays, one taken away meanwhile stays away, and one that comes later shows`, async () => {
    lines = withCard(at, 'old', many(1, 300))
    await readTwoPagesUp()
    await drop()
    hold = holdPast = true
    await link()
    if (at < 200) {
      lineAsks().at(-1)!.answer()
      await settle()
    }
    hearCard(at, null)
    hearCard(at + 1, 'live')
    await upTo(at)
    await settle()
    assert.deepEqual([cardOn(at), cardOn(at + 1), cardOn(at + 2)], [null, 'live', null])
    hearCard(at + 2, 'later')
    assert.equal(cardOn(at + 2), 'later')
  })

for (const at of [290, 190])
  for (const ends of ['is done', 'fails'])
    test(`a preview on line ${at} the reader takes away before the connection is back stays away while that is being sent, and is right when it ${ends}`, async () => {
      lines = withCard(at, 'old', many(1, 300))
      await readTwoPagesUp()
      await drop()
      chat().hideEmbed(lineAt(at)!)
      assert.equal(cardOn(at), null)
      lines = [...lines, { id: 301 }]
      await link()
      assert.equal(shown().at(-1), 301)
      assert.equal(cardOn(at), null)
      if (ends === 'is done') hides[0]!.done()
      else hides[0]!.fail()
      await settle()
      assert.equal(cardOn(at), ends === 'is done' ? null : 'old')
    })

for (const at of [290, 190])
  test(`a preview on line ${at} taken away for good before an older answer lands does not come back with it`, async () => {
    lines = withCard(at, 'old', many(1, 300))
    await readTwoPagesUp()
    await drop()
    hold = holdPast = true
    await link()
    if (at < 200) {
      lineAsks().at(-1)!.answer()
      await settle()
    }
    chat().hideEmbed(lineAt(at)!)
    hides[0]!.done()
    await settle()
    await upTo(at)
    await settle()
    assert.equal(cardOn(at), null)
  })

for (const [what, next] of [['switching accounts', 'cat'], ['signing out', null], ['signing in', 'dan']] as const)
  for (const fails of [false, true])
    test(`${what} while a missed preview is asked for and one is being taken away, and the ask ${fails ? 'fails' : 'answers'}: the next viewer sees only their own`, async () => {
      if (what === 'signing in') {
        who = null
        store.set(meAtom, null)
      }
      lines = withCard(291, 'kept', many(1, 300))
      await readTwoPagesUp()
      await drop()
      lines = withCard(190, 'theirs')
      holdPast = true
      await link()
      chat().hideEmbed(lineAt(291)!)
      const [old] = pastAsks()
      leaveRoom()
      who = next
      store.set(meAtom, next)
      lines = withCard(190, 'mine')
      await enter()
      await link()
      if (fails) old!.fail()
      else old!.answer()
      await settle()
      assert.notEqual(cardOn(190), 'theirs')
      assert.equal(cardOn(291), 'kept')
      hides[0]!.fail()
      holdPast = false
      await pass(40_000)
      chat().setFollowing(false)
      await settle()
      while (!shown().includes(190)) await chat().loadOlder()
      assert.deepEqual([cardOn(190), cardOn(291)], ['mine', 'kept'])
      assert.equal(store.get(chat().noticeAtom), null)
    })

test('the panel is told to keep its place once for an answer that changes held lines, and not for one that changes none', async () => {
  lines = many(1, 300)
  await readTwoPagesUp()
  let times = 0
  store.sub(chat().resizedAtom, () => times++)
  const told = () => times
  const start = told()
  await drop()
  await link()
  await pass(60_000)
  assert.equal(told(), start)
  await drop()
  lines = withCard(290, 'new', give(150, { up: ['bob'] }))
  await link()
  await pass(60_000)
  assert.equal(told(), start + 2)
  hearCard(150, 'live')
  assert.equal(told(), start + 3)
  hearCard(20, 'not held')
  hear({ type: 'embed', topic: `chat:${server}/side`, id: '150-0', embed: null })
  assert.equal(told(), start + 3)
})

test('the panel is told to keep its place for a reaction that takes or frees room on a held line, and not for one more of the same', async () => {
  lines = many(1, 300)
  await readTwoPagesUp()
  let times = 0
  store.sub(chat().resizedAtom, () => times++)
  const told = () => times
  const start = told()
  const names = Array.from({ length: 10 }, (_, i) => `u${i}`)
  hearReact(150, 'up', names[0]!, true)
  assert.equal(told(), start + 1)
  for (const name of names.slice(0, 9)) hearReact(150, 'up', name, true)
  assert.equal(told(), start + 1)
  hearReact(150, 'up', names[9]!, true)
  assert.equal(told(), start + 2)
  hearReact(150, 'fire', 'bob', true)
  assert.equal(told(), start + 3)
  hearReact(150, 'fire', 'bob', false)
  assert.equal(told(), start + 4)
  hearReact(20, 'up', 'bob', true)
  hearReact(150, 'fire', 'bob', true, 'side')
  assert.equal(told(), start + 4)
  for (const name of names) hearReact(150, 'up', name, false)
  assert.equal(told(), start + 6)
  assert.deepEqual(wornBy(150), {})
})

const readsNearTheEnd = async () => {
  await enter()
  await link()
  chat().setFollowing(false)
  await chat().openLine('100-0')
  await chat().openLine('240-0')
  assert.equal(store.get(chat().pinnedAtom), true)
  assert.deepEqual(shown(), ids(200, 280))
  asks = []
}
const skips = () => hear({ type: 'gap', topic: `chat:${server}/general`, missed: 3 })
const seenOn = (id: number) => [wornBy(id), cardOn(id)]

for (const at of [280, 230, 200])
  test(`reactions and previews the server skipped on line ${at} of 300 show for a reader who holds up to line 280`, async () => {
    lines = many(1, 300)
    await readsNearTheEnd()
    lines = [...withCard(at, 'new', give(at, { up: ['bob'] })), { id: 301 }]
    skips()
    await pass(60_000)
    assert.equal(shown().at(-1), 280)
    assert.deepEqual(seenOn(at), [{ up: ['bob'] }, 'new'])
  })

test('reactions and previews that come and go while skipped ones are asked for stay as they were heard', async () => {
  lines = withCard(280, 'old', give(280, { up: ['bob', 'cy'], fire: ['dan'] }, many(1, 300)))
  await readsNearTheEnd()
  lines = withCard(280, 'old', give(280, { up: ['bob', 'cy', 'eve'], fire: ['dan'] }))
  hold = true
  skips()
  await pass(5_000)
  hearReact(280, 'up', 'bob', false)
  hearReact(280, 'fire', 'dan', false)
  hearReact(280, 'wave', 'cy', true)
  hearCard(280, null)
  hold = false
  lineAsks().at(-1)!.answer()
  await settle()
  assert.deepEqual(seenOn(280), [{ up: ['cy', 'eve'], wave: ['cy'] }, null])
})

for (const [what, first, next] of [['switching accounts', 'ann', 'cat'], ['signing out', 'ann', null], ['signing in', null, 'dan']] as const)
  for (const fails of [false, true])
    test(`${what} while skipped reactions are asked for, and the ask ${fails ? 'fails' : 'answers'}: the next viewer sees only their own`, async () => {
      who = first
      store.set(meAtom, first)
      lines = many(1, 300)
      await readsNearTheEnd()
      lines = withCard(280, 'theirs', give(280, { up: ['bob', ...(first ? [first] : [])] }))
      hold = true
      skips()
      await pass(5_000)
      const old = lineAsks().at(-1)!
      leaveRoom()
      who = next
      store.set(meAtom, next)
      lines = withCard(280, 'mine', give(280, { fire: ['bob', ...(next ? [next] : [])] }, many(1, 300)))
      hold = false
      await enter()
      await link()
      if (fails) old.fail()
      else old.answer()
      await pass(40_000)
      chat().setFollowing(false)
      await chat().openLine('280-0')
      assert.deepEqual(seenOn(280), [{ fire: ['bob', ...(next ? [next] : [])] }, 'mine'])
      assert.equal(lineAt(280)?.reactions?.[0]?.me, next ? true : undefined)
    })

const placesNoted = () => {
  const noted: { edge: string; lines: number[] }[] = []
  const off = store.sub(chat().resizedAtom, () => noted.push({ edge: store.get(chat().resizedAtom).edge, lines: shown() }))
  return { noted, off }
}

test('a deleted line has the place noted while the line is still there, by the lower edge', async () => {
  await enter()
  await link()
  const { noted, off } = placesNoted()
  chat().removeLine('2-0', 'general')
  off()
  assert.deepEqual(noted, [{ edge: 'bottom', lines: [1, 2, 3] }])
  assert.deepEqual(shown(), [1, 3])
})

test('a line that is not in the open channel leaves the place alone', async () => {
  others = { games: many(11, 13) }
  await enter()
  await link()
  const { noted, off } = placesNoted()
  chat().removeLine('12-0', 'games')
  chat().removeLine('99-0', 'general')
  off()
  assert.deepEqual(noted, [])
  assert.deepEqual(shown(), [1, 2, 3])
})

test('an own deletion that is refused has the place noted when the line goes and when it comes back', async () => {
  await enter()
  await link()
  refuse = true
  const { noted, off } = placesNoted()
  chat().deleteOwn(store.get(chat().linesAtom).find((line) => line.id === '2-0')!)
  await settle()
  off()
  assert.deepEqual(noted, [{ edge: 'bottom', lines: [1, 2, 3] }, { edge: 'bottom', lines: [1, 3] }])
  assert.deepEqual(shown(), [1, 2, 3])
})

test('lines found deleted after a lost connection have the place noted before each goes', async () => {
  await enter()
  await link()
  await drop()
  without(1)
  without(2)
  const { noted, off } = placesNoted()
  await link()
  off()
  assert.deepEqual(noted.map(({ edge }) => edge), noted.map(() => 'bottom'))
  assert.deepEqual(noted[0]?.lines, [1, 2, 3])
  assert.deepEqual(shown(), [3])
})
