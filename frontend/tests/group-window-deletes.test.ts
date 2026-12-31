import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: () => true } })

type Said = { kind: string; topics?: string[]; since?: Record<string, string> }
let topics: string[] = []
let rev = 0
let up = true
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: Said) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind === 'fill' && up) fill(msg.since ?? {})
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const hear = (frame: object) => {
  if (up) port.onmessage?.({ data: { kind: 'frame', frame } })
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
async function link(on: boolean) {
  up = on
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
  hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
  await settle()
}

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const lineOf = (n: number, from = 'bob') => ({ id: `${n}-0`, from, text: `line ${n}`, at: n, verified: true, groups: [], avatar: null, images: [] })
type Line = ReturnType<typeof lineOf>
let chans: Record<string, Line[]> = {}
let said = 0
let server = ''
let rooms = 0
const topicOf = (channel: string) => `chat:${server}/${channel}`
const number = (id: string) => Number.parseInt(id, 10)
function say(channel: string, from = 'bob') {
  const line = lineOf(++said, from)
  chans[channel]!.push(line)
  hear({ type: 'message', topic: topicOf(channel), ...line })
}
function fill(since: Record<string, string>) {
  setTimeout(() => {
    for (const [topic, id] of Object.entries(since)) {
      const more = (chans[topic.split('/')[1]!] ?? []).filter((line) => line.at > number(id))
      if (more.length >= 100) hear({ type: 'gap', topic })
      else for (const line of more) hear({ type: 'message', topic, ...line })
    }
  }, 5)
}

let asks: string[] = []
let refuses: RegExp | null = null
let holds: RegExp | null = null
let waiting: { what: string; go: () => void }[] = []
let deletes: ((how: 'done' | 'lost' | 'refused') => Promise<void>)[] = []

const says = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
function answer(url: URL): Response {
  const [, root, , channel, what, id] = url.pathname.split('/')
  if (url.pathname.endsWith('/messages')) return says(200, Object.fromEntries(Object.entries(chans).map(([name, all]) => [name, all.slice(-100)])))
  if (root === 'chat') {
    const all = chans[channel!] ?? []
    const [from, seq] = (url.searchParams.get('id') ?? '').split('-').map(Number)
    const older = (line: Line) => line.at < from! || (line.at === from && seq! > 0)
    if (what === 'around') {
      const at = all.findIndex((line) => line.id === id)
      return says(200, { lines: at < 0 ? [] : all.slice(Math.max(0, at - 25), at + 26) })
    }
    if (what === 'after') return says(200, { lines: all.filter((line) => line.at > from!).slice(0, 50) })
    return says(200, { lines: url.searchParams.has('id') ? all.filter(older).slice(-50) : all.slice(-100) })
  }
  if (/^\/api\/groups\/\w+$/.test(url.pathname))
    return says(200, {
      name: server, badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: PERMS, roles: [], channels: Object.keys(chans).map((name, i) => ({ name, about: '', home: i === 0 })), roster: [], roster_next: null, holders: {}
    })
  return says(200, {})
}
const kindOf = (url: URL) => {
  if (url.pathname.endsWith('/messages')) return 'pages'
  const [, root, , channel, what] = url.pathname.split('/')
  return root === 'chat' ? `${what === 'before' && !url.searchParams.has('id') ? 'newest' : what} ${channel}` : 'other'
}

function unsay(channel: string, at: number): boolean {
  const there = chans[channel]?.some((line) => line.at === at) ?? false
  if (there) chans[channel] = chans[channel]!.filter((line) => line.at !== at)
  if (there) hear({ type: 'delete', topic: topicOf(channel), id: `${at}-0` })
  return there
}
function askDelete(path: string): Promise<Response> {
  const [, , , , , channel, , id] = path.split('/')
  return new Promise((done, lose) =>
    deletes.push(async (how) => {
      if (how === 'refused') done(says(403, { error: 'not allowed' }))
      else if (!chans[channel!]) done(says(404, { error: 'no such channel' }))
      else if (!unsay(channel!, number(id!))) done(says(404, { error: 'no such line' }))
      else if (how === 'done') done(new Response(null, { status: 204 }))
      else lose(new TypeError('failed to fetch'))
      await settle()
    })
  )
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input), 'http://local/')
  if (init?.method === 'DELETE') return askDelete(url.pathname)
  const what = kindOf(url)
  if (what !== 'other') asks.push(what)
  const read = answer(url)
  if (holds?.test(what)) await new Promise<void>((go) => waiting.push({ what, go }))
  if (!up) throw new TypeError('failed to fetch')
  return refuses?.test(what) ? says(503, { error: 'down' }) : read
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { waitingAtom } = await import('../src/infra/refusal-told.ts')
const { refusalWords } = await import('../src/infra/unsaved.ts')

const pass = async (ms: number) => {
  const step = ms > 60_000 ? 1_000 : 50
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left))
    await settle()
  }
}
const free = async (what = /./) => {
  const go = waiting.filter((one) => what.test(one.what))
  waiting = waiting.filter((one) => !go.includes(one))
  for (const one of go) one.go()
  await settle()
}
const newestAsks = () => asks.filter((what) => what.startsWith('newest')).length

const chat = () => serverChat(server)
const held = () => store.get(chat().linesAtom).map((line) => line.at)
const away = () => store.get(chat().pinnedAtom)
const all = () => chans[store.get(chat().channelAtom)]!.map((line) => line.at)
function noHole() {
  const [mine, theirs] = [held(), all()]
  const from = theirs.indexOf(mine[0]!)
  assert.deepEqual(mine, theirs.slice(from, from + mine.length))
}
function atTheEnd() {
  noHole()
  assert.equal(held().at(-1), all().at(-1))
  assert.equal(away(), false)
}
const readsUp = async (pages: number) => {
  chat().setFollowing(false)
  for (let i = 0; i < pages; i++) {
    const lines = store.get(chat().linesAtom)
    const leave = chat().watchList({ handOn: () => false, held: () => false, glides: () => false, touch: false, seen: () => ({ first: lines[0]!.id, last: lines[Math.min(20, lines.length - 1)]!.id }) })
    await chat().loadOlder()
    await pass(150)
    leave()
  }
}
let leaves: (() => void) | null = null
async function enter() {
  server = `club${++rooms}`
  enterRoom(server)
  leaves = chat().join()
  chat().showChannel('general')
  await pass(100)
}
const lineAt = (at: number) => store.get(chat().linesAtom).find((line) => line.at === at)!
const isGone = (at: number, channel = 'general') => store.get(chat().deletedAtom).has(`${channel}/${at}-0`)
const notice = () => store.get(chat().noticeAtom)?.words
const told = () => store.get(waitingAtom).map((one) => ('unsaved' in one ? refusalWords(one.unsaved, one.title !== null).text : one.error))
const loses = (at: number) => chat().deleteOwn(lineAt(at))

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
await link(true)

beforeEach(async () => {
  store.set(meAtom, 'ann')
  said = 1000
  chans = { general: Array.from({ length: 900 }, () => lineOf(++said)), other: Array.from({ length: 10 }, () => lineOf(++said)) }
  refuses = null
  store.set(waitingAtom, [])
  holds = null
  waiting = []
  deletes = []
  asks = []
})
afterEach(async () => {
  holds = null
  await free()
  if (!up) await link(true)
  leaves?.()
  leaves = null
  leaveRoom()
  await pass(1_000)
})

test('a message whose delete is done stays gone when only the answer is lost', async () => {
  await enter()
  loses(1890)
  await deletes[0]!('lost')
  assert.equal(held().includes(1890), false)
  assert.equal(isGone(1890), true)
  assert.equal(notice(), undefined)
  atTheEnd()
})

test('a message deleted elsewhere while the link was away stays gone when it is deleted here', async () => {
  await enter()
  await link(false)
  unsay('general', 1890)
  loses(1890)
  await deletes[0]!('done')
  assert.equal(held().includes(1890), false)
  assert.equal(isGone(1890), true)
  assert.equal(notice(), undefined)
  await link(true)
  await pass(200)
  atTheEnd()
})

test('a page read before the delete does not bring back a message the server says is gone', async () => {
  await enter()
  holds = /pages/
  hear({ type: 'gap', topic: topicOf('general') })
  await settle()
  loses(1890)
  chans.general = chans.general!.filter((line) => line.at !== 1890)
  await free()
  await deletes[0]!('done')
  await pass(200)
  assert.equal(held().includes(1890), false)
  assert.equal(isGone(1890), true)
  atTheEnd()
})

test('a message whose delete and answer were both lost comes back, and the second delete settles it', async () => {
  await enter()
  await link(false)
  loses(1890)
  await deletes[0]!('lost')
  assert.equal(held().includes(1890), true)
  assert.equal(isGone(1890), false)
  assert.deepEqual([notice(), told()], [undefined, ['delete message: could not reach the server']])
  loses(1890)
  await deletes[1]!('done')
  assert.equal(held().includes(1890), false)
})

test('a refused delete brings the message back in its place and says so', async () => {
  await enter()
  loses(1890)
  say('general')
  await deletes[0]!('refused')
  assert.equal(isGone(1890), false)
  assert.match(notice()!, /not deleted/)
  atTheEnd()
})

for (const [when, back] of [
  ['before', true],
  ['after', false]
] as const)
  test(`a delete refused in another channel, ${when} the first is opened again: the message is back in its own channel only`, async () => {
    await enter()
    loses(1890)
    chat().showChannel('other')
    if (back) await deletes[0]!('refused')
    assert.deepEqual(held(), all())
    chat().showChannel('general')
    if (!back) await deletes[0]!('refused')
    assert.equal(held().includes(1890), true)
    atTheEnd()
    chat().showChannel('other')
    assert.deepEqual(held(), all())
  })

test('a delete refused after its channel was left far back: the newest page comes in whole', async () => {
  await enter()
  await readsUp(8)
  const [at] = held().slice(-1)
  loses(at!)
  holds = /newest/
  chat().showChannel('other')
  say('general')
  await deletes[0]!('refused')
  assert.deepEqual(held(), all())
  chat().showChannel('general')
  noHole()
  await free()
  atTheEnd()
})

test('a delete refused while its channel waits for the newest page puts nothing old on screen', async () => {
  await enter()
  await readsUp(8)
  loses(held().at(-1)!)
  holds = /newest/
  chat().showChannel('other')
  chat().showChannel('general')
  await deletes[0]!('refused')
  assert.deepEqual(held(), [])
  await free()
  atTheEnd()
})

test('a delete refused after the messages under it were cut leaves no hole', async () => {
  await enter()
  const [top] = held()
  loses(top!)
  for (let i = 0; i < 150; i++) say('general')
  await pass(300)
  assert.equal(held().length, 200)
  await deletes[0]!('refused')
  atTheEnd()
  await readsUp(2)
  noHole()
  assert.equal(held().includes(top!), true)
})

test('the oldest message held comes back only where no message is missing under it', async () => {
  await enter()
  const [top] = held()
  loses(top!)
  chat().showChannel('other')
  await deletes[0]!('refused')
  chat().showChannel('general')
  atTheEnd()
  await readsUp(2)
  noHole()
  assert.equal(held().includes(top!), true)
})

test('the only message of a channel comes back when its delete is refused after another one was said', async () => {
  chans.general = [lineOf(++said)]
  const only = said
  await enter()
  loses(only)
  say('general')
  await deletes[0]!('refused')
  assert.deepEqual(held(), all())
})

test('the only message of a channel comes back when its delete is refused in another one', async () => {
  chans.other = [lineOf(++said)]
  const only = said
  await enter()
  chat().showChannel('other')
  loses(only)
  assert.deepEqual(held(), [])
  chat().showChannel('general')
  await deletes[0]!('refused')
  chat().showChannel('other')
  assert.deepEqual(held(), [only])
})

for (const where of ['general', 'other'])
  test(`a channel renamed while a delete is on its way, ${where} open: the message is back under the new name`, async () => {
    await enter()
    loses(1890)
    chat().showChannel(where)
    chans = { talk: chans.general!, other: chans.other! }
    chat().moveChannelLines('general', 'talk')
    await deletes[0]!('done')
    assert.equal(isGone(1890, 'talk'), false)
    if (where === 'other') {
      assert.deepEqual(held(), all())
      chat().showChannel('talk')
    }
    assert.equal(held().includes(1890), true)
    assert.equal(lineAt(1890).channel ?? 'talk', 'talk')
    atTheEnd()
  })

for (const [what, turns] of [
  ['signs out', null],
  ['switches account', 'cy']
] as const)
  test(`someone who ${what} with a delete on its way does not see it come back`, async () => {
    await enter()
    loses(1890)
    store.set(meAtom, turns)
    store.set(accountAtom, store.get(accountAtom) + 1)
    const before = held()
    await deletes[0]!('refused')
    assert.deepEqual(held(), before)
    assert.equal(notice(), undefined)
  })

test('a group left with a delete on its way keeps no message', async () => {
  await enter()
  loses(1890)
  const old = chat()
  leaves?.()
  leaves = null
  leaveRoom()
  await pass(1_000)
  assert.deepEqual(store.get(old.linesAtom), [])
  await deletes[0]!('refused')
  assert.deepEqual(store.get(old.linesAtom), [])
})

for (const how of ['land', 'are refused'])
  test(`a message deleted while the link was away is not brought back by a newest page read before it, the fresh pages ${how}`, async () => {
    await enter()
    await readsUp(8)
    asks = []
    holds = /newest|pages/
    chat().backToLatest()
    await settle()
    await link(false)
    unsay('general', 1890)
    await link(true)
    if (how === 'are refused') refuses = /pages/
    await free(/newest/)
    holds = null
    await free()
    await pass(500)
    assert.equal(newestAsks(), 2)
    assert.equal(held().includes(1890), false)
    atTheEnd()
  })
