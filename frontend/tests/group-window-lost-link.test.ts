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
let refusal = 503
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
  return refuses?.test(what) ? says(refusal, { error: 'down' }) : read
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { ApiError } = await import('../src/infra/api.ts')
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
  refusal = 503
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
    assert.deepEqual(chat().takeScrollPlan(), { id: chans.general![300]!.id })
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

const sees = (from: number, to: number) => {
  const at = (n: number) => store.get(chat().linesAtom).at(n)!.id
  return chat().watchList({ handOn: () => false, held: () => false, glides: () => false, touch: false, seen: () => ({ first: at(from), last: at(to) }) })
}
const readsDown = async () => {
  const leave = sees(-20, -1)
  for (let i = 0; i < 40 && away(); i++) {
    await chat().loadNewer()
    await pass(150)
    assert.ok(held().length <= 300)
    noHole()
  }
  leave()
  atTheEnd()
}

test('someone who reads up and is back at the end before the messages are cut can go on down', async () => {
  await readsBack()
  let leave = sees(0, 20)
  await chat().loadOlder()
  await chat().loadOlder()
  leave()
  leave = sees(-20, -1)
  await pass(500)
  leave()
  assert.equal(held().length, 300)
  assert.equal(away(), true)
  const [top] = held()
  await readsDown()
  assert.ok(held()[0]! > top!)
})

test('a full window asked to go down keeps the messages above someone reading at its top', async () => {
  await readsBack()
  const leave = sees(0, 20)
  await chat().loadOlder()
  await chat().loadOlder()
  const [top] = held()
  asks = []
  await chat().loadNewer()
  await pass(500)
  leave()
  assert.equal(held()[0], top)
  noHole()
})

function renames(from: string, to: string) {
  chans = Object.fromEntries(Object.entries(chans).map(([name, all]) => [name === from ? to : name, all]))
  chat().moveChannelLines(from, to)
}

for (const [how, lands] of [
  ['first', true],
  ['last', false]
] as const)
  test(`back to latest gets there when the channel is renamed before the answer, the old answer ${how}`, async () => {
    await readsBack()
    asks = []
    holds = /newest/
    chat().backToLatest()
    await settle()
    renames('general', 'talk')
    say('talk')
    await settle()
    if (lands) await free(/general/)
    await free(/talk/)
    await free()
    await pass(200)
    assert.deepEqual(asks, ['newest general', 'newest talk'])
    atTheEnd()
  })

for (const back of [true, false])
  test(`a channel renamed while its newest page is on its way fills up${back ? '' : ', opened after it'}`, async () => {
    await readsBack()
    holds = /newest/
    chat().showChannel('other')
    await settle()
    if (back) chat().showChannel('general')
    renames('general', 'talk')
    say('talk')
    holds = null
    await free()
    if (!back) chat().showChannel('talk')
    await pass(200)
    assert.ok(held().length >= 50)
    atTheEnd()
  })

for (const [how, goes] of [
  ['back to latest gets there', () => chat().backToLatest()],
  ['a channel come back to fills up', () => (chat().showChannel('other'), chat().showChannel('general'))]
] as const)
  test(`${how} when it is renamed and the old name is answered with "no such channel"`, async () => {
    await readsBack()
    holds = /newest/
    goes()
    await settle()
    renames('general', 'talk')
    refuses = /general/
    refusal = 404
    holds = null
    await free()
    await pass(200)
    assert.ok(held().length >= 50)
    atTheEnd()
    assert.equal(store.get(chat().noticeAtom)?.text ?? null, null)
  })

test('a channel dropped from the list while going back to latest can still be scrolled down', async () => {
  await readsBack()
  holds = /newest/
  chat().backToLatest()
  await settle()
  chat().dropChannel('general')
  holds = null
  await free()
  await readsDown()
})

test('back to latest gets there when another channel takes the name before the answer', async () => {
  await readsBack()
  holds = /newest/
  chat().backToLatest()
  await settle()
  delete chans.general
  renames('other', 'general')
  holds = null
  await free()
  await pass(200)
  atTheEnd()
})

test('a new channel under the old name does not get the lines of the renamed one', async () => {
  await readsBack()
  holds = /newest/
  chat().backToLatest()
  await settle()
  renames('general', 'talk')
  chans.general = [lineOf(++said)]
  await free()
  chat().showChannel('general')
  await pass(200)
  assert.equal(held().some((at) => at < said), false)
})

const sealedOf = (n: number) => ({ ...lineOf(n), id: `s${n}`, sealed: {} })
let sealedAsks = 0
let sealedFails = false
let sealedGate: Promise<void> | null = null
let sealedTo = 0
let sealedStatus = 0
async function comesBackSealed() {
  await enter()
  hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
  await pass(100)
  sealedAsks = 0
  sealedFails = false
  sealedGate = null
  sealedTo = 5000
  sealedStatus = 0
  const page = (from: number, to: number) => ({ lines: Array.from({ length: to - from }, (_, i) => sealedOf(from + 1 + i)) as never[], next: `s${from + 1}` })
  chat().seal = {
    newest: async () => {
      sealedAsks++
      const now = page(sealedTo - 50, sealedTo)
      const [fails, status] = [sealedFails, sealedStatus]
      await sealedGate
      if (status) throw new ApiError('no', status)
      if (fails || !up) throw new TypeError('failed to fetch')
      return now
    },
    older: async (_: string, before: string) => page(Number(before.slice(1)) - 51, Number(before.slice(1)) - 1),
    around: async () => page(3000, 3050),
    newer: async () => [],
    open: () => undefined,
    renew: () => undefined
  } as never
  await chat().openLine('s3020')
  assert.equal(away(), true)
}
const sealedRight = () => assert.deepEqual(store.get(chat().linesAtom).map((line) => line.id), Array.from({ length: 50 }, (_, i) => `s${sealedTo - 49 + i}`))

test('an encrypted channel whose newest page fails is asked for again, less and less often, and fills up', async () => {
  await comesBackSealed()
  sealedFails = true
  chat().showChannel('other')
  await pass(100)
  chat().showChannel('general')
  await pass(60_000)
  assert.ok(sealedAsks > 3 && sealedAsks < 14, `${sealedAsks} asks`)
  sealedFails = false
  await pass(60_000)
  sealedRight()
  const done = sealedAsks
  await pass(60_000)
  assert.equal(sealedAsks, done)
})

test('an encrypted channel come back to while the link is away fills up once it returns', async () => {
  await comesBackSealed()
  await link(false)
  chat().showChannel('other')
  chat().showChannel('general')
  await pass(300)
  await link(true)
  await pass(200)
  sealedRight()
})

test('an encrypted channel shows its newest messages when the link blips before they are there', async () => {
  await comesBackSealed()
  let open = () => undefined as void
  sealedGate = new Promise((done) => (open = done))
  chat().showChannel('other')
  chat().showChannel('general')
  await blip()
  await pass(200)
  open()
  await pass(200)
  sealedRight()
})

test('an encrypted channel whose newest page is asked for again after a blip and then refused fills up later', async () => {
  await comesBackSealed()
  let open = () => undefined as void
  sealedGate = new Promise((done) => (open = done))
  chat().showChannel('other')
  chat().showChannel('general')
  await blip()
  sealedGate = null
  open()
  sealedStatus = 503
  await pass(300)
  assert.ok(sealedAsks > 1)
  assert.equal(held().length, 0)
  sealedStatus = 0
  await pass(60_000)
  sealedRight()
})

test('an encrypted channel whose newest page is refused for good is not asked for over and over', async () => {
  await comesBackSealed()
  sealedStatus = 403
  chat().showChannel('other')
  chat().showChannel('general')
  await pass(120_000)
  assert.equal(sealedAsks, 1)
})

test('nothing is asked while the link is away, and once when it is back', async () => {
  await comesBackSealed()
  sealedFails = true
  chat().showChannel('other')
  chat().showChannel('general')
  await pass(100)
  await link(false)
  sealedAsks = 0
  await pass(120_000)
  assert.equal(sealedAsks, 0)
  sealedFails = false
  await link(true)
  await pass(60_000)
  assert.equal(sealedAsks, 1)
  sealedRight()
})

test('an encrypted channel whose newest page failed is left alone once another one is open', async () => {
  await comesBackSealed()
  sealedFails = true
  chat().showChannel('other')
  chat().showChannel('general')
  await pass(300)
  chat().showChannel('other')
  await pass(300)
  sealedAsks = 0
  await pass(120_000)
  assert.equal(sealedAsks, 0)
})

test('two channels renamed one after the other: neither shows the messages of the other', async () => {
  chans.other = Array.from({ length: 900 }, () => lineOf(++said))
  await enter()
  holds = /newest/
  await chat().openLine(chans.general![100]!.id)
  chat().showChannel('other')
  await settle()
  await chat().openLine(chans.other![100]!.id)
  chat().showChannel('third')
  await settle()
  renames('general', 'talk')
  renames('other', 'general')
  await free()
  await free()
  for (const name of ['general', 'talk']) {
    chat().showChannel(name)
    await settle()
    await free()
    await pass(200)
    atTheEnd()
  }
})

for (const [what, turns] of [
  ['signs out', null],
  ['switches account', 'cy']
] as const)
  test(`an encrypted channel that waits to be asked for again: someone who ${what} is not shown the old answer`, async () => {
    await comesBackSealed()
    let open = () => undefined as void
    sealedGate = new Promise((done) => (open = done))
    chat().showChannel('other')
    chat().showChannel('general')
    await settle()
    store.set(meAtom, turns)
    store.set(accountAtom, store.get(accountAtom) + 1)
    open()
    await settle()
    assert.equal(store.get(chat().linesAtom).some((line) => line.id.startsWith('s')), false)
  })

for (const [what, plain, open] of [
  ['with old plain messages', true, true],
  ['with none', false, true],
  ['that is not open', true, false]
] as const)
  test(`an encrypted channel ${what} is renamed and its first load under the new name fails: scrolling up reads on`, async () => {
    if (!plain) chans.general = []
    await enter()
    const page = (to: number) => ({ lines: Array.from({ length: 50 }, (_, i) => sealedOf(to - 49 + i)) as never[], next: `s${to - 49}` })
    chat().seal = { older: async (_: string, before: string) => page(Number(before.slice(1)) - 1), open: () => undefined, renew: () => undefined } as never
    const { lines, next } = page(5000)
    chat().putSealed('general', lines, next)
    if (!open) chat().showChannel('other')
    renames('general', 'talk')
    if (!open) chat().showChannel('talk')
    await readsUp(3)
    assert.deepEqual(store.get(chat().linesAtom).map((line) => line.id), Array.from({ length: 200 }, (_, i) => `s${4801 + i}`))
  })

test('an encrypted channel renamed to the name of a dropped one does not go on from the place of that one', async () => {
  await enter()
  const asked: string[] = []
  chat().seal = { older: async (_: string, before: string) => (asked.push(before), { lines: [], next: null }), open: () => undefined, renew: () => undefined } as never
  chat().putSealed('talk', [sealedOf(3000)] as never[], 's3000')
  chat().dropChannel('talk')
  renames('general', 'talk')
  await readsUp(1)
  assert.deepEqual(asked, [])
  noHole()
})
