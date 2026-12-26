import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  __BUILD__: 'b1',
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
const blip = async () => {
  await link(false)
  await link(true)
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

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input), 'http://local/')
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
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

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
async function readsBack() {
  await enter()
  await readsUp(8)
  assert.equal(away(), true)
}
async function comesBack() {
  await readsBack()
  holds = /newest general/
  chat().showChannel('other')
  await settle()
  chat().showChannel('general')
  assert.equal(held().length, 0)
  asks = []
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
await link(true)

beforeEach(async () => {
  store.set(meAtom, 'ann')
  said = 1000
  chans = { general: Array.from({ length: 900 }, () => lineOf(++said)), other: Array.from({ length: 10 }, () => lineOf(++said)) }
  refuses = null
  holds = null
  waiting = []
  asks = []
})
afterEach(async () => {
  holds = null
  await free()
  leaves?.()
  leaves = null
  leaveRoom()
  await pass(1_000)
})

for (const [how, lands] of [
  ['lands', () => free()],
  ['is refused', async () => {
    refuses = /newest/
    await free()
  }],
  ['never comes', async () => undefined]
] as const)
  test(`a channel come back to fills up when the link blips and its newest page ${how}`, async () => {
    await comesBack()
    say('general')
    await blip()
    say('general')
    assert.equal(held().length, 101)
    atTheEnd()
    await lands()
    await pass(500)
    atTheEnd()
    asks = []
    const top = held()[0]!
    await readsUp(1)
    assert.deepEqual(asks, ['before general'])
    assert.equal(all().indexOf(held()[0]!), all().indexOf(top) - 50)
    noHole()
  })

test('a channel come back to while the link is away fills up once it returns', async () => {
  await readsBack()
  await link(false)
  chat().showChannel('other')
  chat().showChannel('general')
  await pass(200)
  say('general')
  await link(true)
  say('general')
  await pass(3_000)
  atTheEnd()
  assert.ok(held().length >= 100)
  await readsUp(1)
  noHole()
  assert.ok(held().length >= 150)
})

test('a channel let go and not opened again has its newest lines ready after a blip', async () => {
  await readsBack()
  holds = /newest general/
  chat().showChannel('other')
  say('general')
  await blip()
  await free()
  holds = null
  asks = []
  chat().showChannel('general')
  assert.equal(held().length, 50)
  atTheEnd()
  assert.deepEqual(asks, [])
})

test('back to latest gets there when the link blips before the answer', async () => {
  await readsBack()
  asks = []
  holds = /newest/
  chat().backToLatest()
  await settle()
  await link(false)
  say('general')
  await link(true)
  await free()
  await free()
  await pass(100)
  atTheEnd()
  assert.equal(newestAsks(), 2)
  assert.equal(chat().takeScrollPlan(), 'bottom')
})

test('back to latest that is refused after a blip says so, asks no more, and scrolling down goes on', async () => {
  await readsBack()
  holds = /newest/
  chat().backToLatest()
  await settle()
  await blip()
  asks = []
  await free()
  refuses = /newest/
  await free()
  assert.equal(store.get(chat().noticeAtom)?.kind, 'error')
  await pass(30_000)
  assert.equal(newestAsks(), 1)
  assert.equal(away(), true)
  const end = held().at(-1)!
  assert.equal(await chat().loadNewer(), true)
  noHole()
  assert.ok(held().at(-1)! > end)
  refuses = null
  holds = null
  chat().backToLatest()
  await pass(100)
  atTheEnd()
})

test('a link that blips again and again asks for the newest page once for each answer that is too old', async () => {
  await readsBack()
  asks = []
  holds = /newest/
  chat().backToLatest()
  await settle()
  for (let i = 0; i < 6; i++) {
    await blip()
    await blip()
    say('general')
    await free()
    assert.equal(waiting.length, 1)
  }
  assert.equal(newestAsks(), 7)
  await free()
  await pass(60_000)
  assert.equal(newestAsks(), 7)
  atTheEnd()
})

for (const [how, opens] of [
  ['a search result', () => chat().openLine(chans.general![300]!.id)],
  ['a quoted message', () => chat().jumpToReply(chans.general![300]!.id)]
] as const)
  test(`${how} opened before the newest page is back can be read up and down from`, async () => {
    await comesBack()
    await opens()
    await settle()
    assert.ok(held().includes(all()[300]!))
    asks = []
    const top = held()[0]!
    await readsUp(1)
    assert.deepEqual(asks, ['before general'])
    assert.equal(all().indexOf(held()[0]!), all().indexOf(top) - 50)
    noHole()
    await free()
    noHole()
    assert.equal(away(), true)
    holds = null
    for (let i = 0; i < 30 && away(); i++) {
      const lines = store.get(chat().linesAtom)
      const leave = chat().watchList({ handOn: () => false, held: () => false, glides: () => false, touch: false, seen: () => ({ first: lines.at(-20)!.id, last: lines.at(-1)!.id }) })
      await chat().loadNewer()
      await pass(150)
      leave()
      noHole()
    }
    atTheEnd()
  })

for (const [then, goes] of [
  ['back to latest is pressed', async () => {
    chat().backToLatest()
    await free()
  }],
  ['the channel is left and opened again', async () => {
    chat().showChannel('other')
    await free()
    chat().showChannel('general')
    await settle()
  }]
] as const)
  test(`a line heard before a search result is opened is there when ${then}`, async () => {
    await comesBack()
    say('general')
    await chat().openLine(chans.general![300]!.id)
    say('general')
    await goes()
    atTheEnd()
  })

for (const [what, turns] of [
  ['signs out', null],
  ['switches account', 'cy']
] as const)
  test(`someone who ${what} while a page is asked for again sees nothing of the old answer`, async () => {
    await readsBack()
    holds = /newest/
    chat().backToLatest()
    await settle()
    await blip()
    await free()
    assert.equal(waiting.length, 1)
    chans.general = chans.general!.map((line) => ({ ...line, text: `for ${turns}` }))
    const before = held()
    store.set(meAtom, turns)
    await free()
    assert.equal(store.get(chat().linesAtom).some((line) => line.text.startsWith('line') && !before.includes(line.at)), false)
  })

test('a group left while a page is asked for again keeps no line and asks no more', async () => {
  await readsBack()
  holds = /newest/
  chat().backToLatest()
  await settle()
  await blip()
  await free()
  assert.equal(waiting.length, 1)
  const old = chat()
  leaves?.()
  leaves = null
  leaveRoom()
  await pass(1_000)
  asks = []
  await free()
  await pass(30_000)
  assert.deepEqual(store.get(old.linesAtom), [])
  assert.deepEqual(asks, [])
})
