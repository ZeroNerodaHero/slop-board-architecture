import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {} } })
const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  innerHeight: 800,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  __BUILD__: 'b1',
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})
AbortSignal.timeout = (ms: number) => {
  const cut = new AbortController()
  setTimeout(() => cut.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
  return cut.signal
}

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
const lineOf = (n: number) => ({ id: `${n}-0`, from: 'ann', text: `line ${n}`, at: n, verified: true, groups: [], avatar: null, images: [] })
const dmOf = (n: number) => ({ id: n, from: 'bob', to: 'ann', text: `dm ${n}`, at: n, images: [], reply: null })
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

interface Ask { path: string; first: boolean; at: number; answer: () => void; trickle: (forMs: number, stopAfterMs?: number) => void; fail: () => void; refuse: () => void; cut: (reason?: Error) => void; over: boolean }
let asks: Ask[] = []
let hang: (path: string) => boolean = () => false
let pages: Record<string, number[]> = {}
let mail: number[] = []
let roomChannels = [channelOf('general', true)]
const bodyOf = (url: URL): unknown => {
  const path = decodeURIComponent(url.pathname)
  if (path.endsWith('/messages')) return Object.fromEntries(Object.entries(pages).map(([name, lines]) => [name, lines.slice(-100).map(lineOf)]))
  const before = Number.parseInt(url.searchParams.get('id') ?? url.searchParams.get('before') ?? '') || Infinity
  if (path.endsWith('/search')) return { lines: (pages.general ?? []).map(lineOf) }
  if (path.startsWith('/chat/')) return { lines: (pages.general ?? []).filter((n) => n < before).slice(-50).map(lineOf) }
  if (path === '/api/dm/bob') return { name: 'bob', friends: true, lines: mail.filter((n) => n < before).slice(-50).map(dmOf) }
  return undefined
}

globalThis.fetch = ((input: string, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://local')
  if (/^\/api\/groups\/\w+$/.test(url.pathname))
    return Promise.resolve(Response.json({
      name: url.pathname.split('/')[3], badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: PERMS, roles: [], channels: roomChannels, roster: [], roster_next: null, holders: {}
    }))
  if (init.method && init.method !== 'GET') return Promise.resolve(Response.json({ name: 'anna', renamed_at: null }))
  const body = bodyOf(url)
  if (body === undefined) return Promise.resolve(Response.json([]))
  const said = JSON.stringify(body)
  return new Promise<Response>((done, fail) => {
    const ask: Ask = {
      path: url.pathname, first: url.searchParams.has('limit'), at: Date.now(), over: false,
      answer: () => ((ask.over = true), done(new Response(said))),
      trickle: (forMs, stopAfterMs = forMs) => {
        const bytes = new TextEncoder().encode(said)
        const steps = Math.ceil(forMs / 1000)
        const size = Math.ceil(bytes.length / steps)
        done(new Response(new ReadableStream({
          start(body) {
            let sent = 0
            const drip = setInterval(() => {
              body.enqueue(bytes.slice(sent * size, (sent + 1) * size))
              sent += 1
              if (sent === steps) {
                ask.over = true
                body.close()
              }
              if (sent === steps || sent * 1000 >= stopAfterMs) clearInterval(drip)
            }, 1000)
            init.signal?.addEventListener('abort', () => {
              if (sent === steps) return
              clearInterval(drip)
              body.error(init.signal!.reason)
            })
          }
        })))
      },
      fail: () => ((ask.over = true), fail(new TypeError('Failed to fetch'))),
      refuse: () => ((ask.over = true), done(Response.json({ error: 'not allowed' }, { status: 403 }))),
      cut: (reason = new TypeError('Failed to fetch')) => {
        ask.over = true
        done(new Response(new ReadableStream({
          start(body) {
            body.enqueue(new TextEncoder().encode(said.slice(0, 12)))
            setImmediate(() => body.error(reason))
          }
        })))
      }
    }
    init.signal?.addEventListener('abort', () => ((ask.over = true), fail(init.signal!.reason)))
    asks.push(ask)
    if (!hang(url.pathname)) ask.answer()
  })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, reloadLines, reloadRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { closeAllDms, dmNoticeAtom, dmThreadsAtom, loadOlderDm, openDmWith } = await import('../src/infra/atoms/dm-atoms.ts')
const { meAtom, renameMe } = await import('../src/infra/atoms/auth-atoms.ts')
const { LateChanges } = await import('../src/infra/late-changes.ts')
const { prefetchRoute } = await import('../src/infra/prefetch.ts')
const { store } = await import('../src/infra/store.ts')

let notes = 0
let round = 0
const open = LateChanges.prototype.open
LateChanges.prototype.open = function (this: never) {
  const late = open.call(this) as ReturnType<typeof open>
  const here = round
  let running = true
  notes += 1
  return {
    ...late,
    close: () => {
      if (running && here === round) notes -= 1
      running = false
      late.close()
    }
  }
} as typeof open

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
let rooms = 0
const chat = () => serverChat(server)
const numbers = () => store.get(chat().linesAtom).map((line) => Number.parseInt(line.id))
const waiting = () => (chat().waitingAtom ? store.get(chat().waitingAtom) : !store.get(chat().loadedAtom) && numbers().length === 0)
const lineAsks = () => asks.filter((ask) => ask.path.endsWith('/messages'))
const say = (n: number) => hear({ type: 'message', topic: `chat:${server}/general`, ...lineOf(n) })
async function enter(where = `hang${++rooms}`) {
  server = where
  enterRoom(server)
  chat().showChannel('general')
  await settle()
  hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
  await settle()
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()

beforeEach(() => {
  store.set(meAtom, 'ann')
  link(true)
  hang = () => false
  pages = { general: [1, 2, 3] }
  mail = [1, 2, 3]
  roomChannels = [channelOf('general', true)]
  asks = []
  notes = 0
  round += 1
})
afterEach(async () => {
  leaveRoom()
  closeAllDms()
  hang = () => false
  await pass(35_000)
  assert.equal(notes, 0, 'every load has ended')
})

test('group: a first ask that hangs is asked again after ten seconds', async () => {
  hang = () => lineAsks().length === 1
  await enter()
  await pass(9_000)
  assert.equal(lineAsks().length, 1)
  assert.equal(waiting(), true)
  await pass(3_000)
  assert.equal(lineAsks().length, 2)
  assert.deepEqual(numbers(), [1, 2, 3])
  await pass(120_000)
  assert.equal(lineAsks().length, 2)
})

test('group: while every ask hangs the notes end, and no more than two asks run at once', async () => {
  hang = () => true
  await enter()
  for (let i = 0; i < 30; i++) {
    await pass(10_000)
    assert.ok(lineAsks().filter((ask) => !ask.over).length <= 2)
    assert.ok(notes <= 2, `${notes} loads keep notes`)
  }
  assert.ok(lineAsks().length >= 6 && lineAsks().length <= 14, `${lineAsks().length} asks in five minutes`)
  assert.equal(waiting(), true)
})

test('group: a slow answer still counts while nothing newer has come', async () => {
  hang = () => true
  await enter()
  await pass(12_000)
  assert.equal(lineAsks().length, 2)
  lineAsks()[0]!.answer()
  await settle()
  assert.deepEqual(numbers(), [1, 2, 3])
})

test('group: a slow answer after a newer one changes nothing', async () => {
  hang = () => lineAsks().length === 1
  await enter()
  pages = { general: range(3, 300) }
  await pass(12_000)
  assert.deepEqual(numbers(), range(201, 300))
  lineAsks()[0]!.answer()
  await settle()
  assert.deepEqual(numbers(), range(201, 300))
})

test('group: a slow first answer does not undo what the reconnect brought', async () => {
  hang = () => lineAsks().length === 1
  await enter()
  say(4)
  link(false)
  await pass(100)
  pages = { general: range(2, 300) }
  link(true)
  await settle()
  assert.deepEqual(numbers(), range(201, 300))
  lineAsks()[0]!.answer()
  await settle()
  assert.deepEqual(numbers(), range(201, 300))
  assert.equal(waiting(), false)
})

test('group: a first ask that hangs through a reconnect still ends with every line', async () => {
  hang = () => lineAsks().length === 1
  await enter()
  pages = { general: [1, 2, 3, 4] }
  say(4)
  link(false)
  await pass(100)
  link(true)
  await settle()
  lineAsks()[0]!.answer()
  await settle()
  assert.deepEqual(numbers(), [1, 2, 3, 4])
})

test('group: the ask after a reconnect that hangs is made again and closes the hole', async () => {
  await enter()
  const before = lineAsks().length
  hang = () => lineAsks().length === before + 1
  link(false)
  await pass(100)
  pages = { general: range(1, 300) }
  link(true)
  await pass(29_000)
  assert.equal(notes, 1)
  await pass(3_000)
  assert.equal(notes, 0)
  assert.equal(lineAsks().length, before + 2)
  assert.deepEqual(numbers(), range(201, 300))
  await pass(120_000)
  assert.equal(lineAsks().length, before + 2)
})

test('group: the ask after a reconnect is not made again once the group is left', async () => {
  await enter()
  hang = () => true
  link(false)
  await pass(100)
  link(true)
  await pass(1_000)
  leaveRoom()
  await pass(1_000)
  const before = lineAsks().length
  await pass(120_000)
  assert.equal(lineAsks().length, before)
})

test('group: older lines that hang can be asked for again', async () => {
  pages = { general: range(1, 300) }
  await enter()
  hang = (path) => path.startsWith('/chat/')
  void chat().loadOlder()
  await pass(31_000)
  assert.equal(notes, 0)
  assert.equal(store.get(chat().noticeAtom)?.words, 'no answer')
  hang = () => false
  await pass(4_000)
  await chat().loadOlder()
  assert.equal(numbers()[0], 151)
})

test('direct message: a first ask that hangs says so, and trying again works', async () => {
  hang = (path) => path === '/api/dm/bob'
  openDmWith('bob')
  await pass(31_000)
  assert.equal(notes, 0)
  assert.equal(store.get(dmThreadsAtom).bob?.failed, true)
  hang = () => false
  openDmWith('bob')
  await settle()
  assert.deepEqual(store.get(dmThreadsAtom).bob?.lines.map((line) => line.id), [1, 2, 3])
})

test('direct message: older lines lost to a dropped connection say so in one whole line', async () => {
  mail = range(1, 120)
  openDmWith('bob')
  await settle()
  hang = (path) => path === '/api/dm/bob'
  const asked = loadOlderDm('bob')
  await settle()
  asks.at(-1)!.cut(new TypeError('Load failed'))
  await asked
  assert.equal(store.get(dmNoticeAtom)?.words, 'lines not loaded: could not reach the server')
})

test('direct message: older lines that hang can be asked for again', async () => {
  mail = range(1, 120)
  openDmWith('bob')
  await settle()
  hang = (path) => path === '/api/dm/bob'
  void loadOlderDm('bob')
  await pass(31_000)
  assert.equal(notes, 0)
  assert.match(String(store.get(dmNoticeAtom)?.words), /lines not loaded: no answer/)
  hang = () => false
  await loadOlderDm('bob')
  assert.equal(store.get(dmThreadsAtom).bob?.lines[0]?.id, 21)
})

test('direct message: the ask after a reconnect that hangs ends and leaves the lines as they were', async () => {
  openDmWith('bob')
  await settle()
  hang = (path) => path === '/api/dm/bob'
  link(false)
  await pass(100)
  link(true)
  await pass(31_000)
  assert.equal(notes, 0)
  assert.deepEqual(store.get(dmThreadsAtom).bob?.lines.map((line) => line.id), [1, 2, 3])
})

test('a channel that came into view is loading until its lines are known, never empty', async () => {
  await enter()
  roomChannels = [channelOf('general', true), channelOf('staff')]
  pages = { general: [1, 2, 3], staff: [7, 8] }
  hang = () => true
  await reloadRoom()
  await settle()
  chat().showChannel('staff')
  assert.equal(waiting(), true)
  lineAsks().at(-1)!.fail()
  await settle()
  assert.equal(waiting(), true)
  hang = () => false
  await pass(2_000)
  assert.deepEqual(numbers(), [7, 8])
  assert.equal(waiting(), false)
})

test('a channel that came into view with no lines says so once that is known', async () => {
  await enter()
  roomChannels = [channelOf('general', true), channelOf('staff')]
  pages = { general: [1, 2, 3], staff: [] }
  await reloadRoom()
  await settle()
  chat().showChannel('staff')
  assert.equal(waiting(), false)
  chat().showChannel('general')
  assert.equal(waiting(), false)
})

test('an older answer without the new channel does not call it empty', async () => {
  await enter()
  hang = () => true
  link(false)
  await pass(100)
  link(true)
  await settle()
  const older = lineAsks().length - 1
  roomChannels = [channelOf('general', true), channelOf('staff')]
  await reloadRoom()
  await settle()
  chat().showChannel('staff')
  lineAsks()[older]!.answer()
  await settle()
  assert.equal(waiting(), true)
})

test('a channel deleted and made again while the link was down looks loading until its lines are known', async () => {
  roomChannels = [{ ...channelOf('general', true), uid: 'u1' }]
  await enter()
  assert.deepEqual(numbers(), [1, 2, 3])
  hang = () => true
  roomChannels = [{ ...channelOf('general', true), uid: 'u2' }]
  pages = { general: [8] }
  await reloadRoom()
  await settle()
  assert.deepEqual(numbers(), [])
  assert.equal(waiting(), true)
  lineAsks().at(-1)!.answer()
  await settle()
  assert.deepEqual(numbers(), [8])
  assert.equal(waiting(), false)
})

test('a channel renamed while its lines are asked for again: neither old answer is filed, and it has its lines', async () => {
  hang = () => true
  await enter()
  await pass(11_000)
  assert.equal(lineAsks().length, 2)
  hear({ type: 'group', group: server, what: 'channel_renamed', channel: 'general', name: 'lobby' })
  pages = { lobby: [1, 2, 3] }
  roomChannels = [channelOf('lobby', true)]
  hang = () => false
  lineAsks()[0]!.answer()
  await settle()
  chat().showChannel('lobby')
  assert.equal(lineAsks().length, 3)
  assert.deepEqual(numbers(), [1, 2, 3])
  lineAsks()[1]!.answer()
  await pass(35_000)
  assert.equal(lineAsks().length, 3)
  assert.deepEqual(numbers(), [1, 2, 3])
  chat().showChannel('general')
  assert.deepEqual(numbers(), [])
})

test('a channel renamed while the ask after a reconnect hangs gets the lines it missed', async () => {
  await enter()
  link(false)
  await pass(100)
  hang = () => true
  link(true)
  await settle()
  const gap = lineAsks().at(-1)!
  hear({ type: 'group', group: server, what: 'channel_renamed', channel: 'general', name: 'lobby' })
  pages = { lobby: range(1, 300) }
  roomChannels = [channelOf('lobby', true)]
  await settle()
  hang = () => false
  gap.answer()
  for (const ask of lineAsks()) if (!ask.over) ask.answer()
  await pass(1_000)
  chat().showChannel('lobby')
  assert.deepEqual(numbers(), range(201, 300))
})

for (const [when, wait] of [['before', 5_000], ['after', 10_050]] as const)
  test(`a channel renamed ${when} its hanging first ask is given up has its lines, and the late answer changes nothing`, async () => {
    hang = () => lineAsks().length === 1
    await enter()
    await pass(wait)
    hear({ type: 'group', group: server, what: 'channel_renamed', channel: 'general', name: 'lobby' })
    pages = { lobby: [1, 2, 3, 4] }
    roomChannels = [channelOf('lobby', true)]
    await pass(12_000)
    chat().showChannel('lobby')
    assert.deepEqual(numbers(), [1, 2, 3, 4])
    lineAsks()[0]!.answer()
    await settle()
    assert.deepEqual(numbers(), [1, 2, 3, 4])
    assert.equal(waiting(), false)
  })

for (const [what, from, to] of [
  ['signing out', 'ann', null],
  ['signing in', null, 'ann'],
  ['switching accounts', 'ann', 'bob']
] as const)
  for (const fails of [false, true])
    test(`${what} while the first ask hangs: its answer never shows${fails ? ', also when the new asks fail' : ''}`, async () => {
      store.set(meAtom, from)
      hang = () => true
      await enter()
      store.set(meAtom, to)
      pages = { general: [7] }
      leaveRoom()
      await enter(server)
      const [old, ...fresh] = lineAsks()
      if (fails) for (const ask of fresh) ask.fail()
      old!.answer()
      await settle()
      assert.deepEqual(numbers(), [])
      assert.equal(waiting(), true)
      hang = () => false
      if (!fails) for (const ask of fresh) ask.answer()
      await pass(3_000)
      assert.deepEqual(numbers(), [7])
      const before = lineAsks().length
      await pass(60_000)
      assert.equal(lineAsks().length, before)
    })

test('switching accounts while the ask after a reconnect is waiting its turn: nothing is asked for the old account', async () => {
  await enter()
  link(false)
  await pass(100)
  hang = () => true
  link(true)
  await settle()
  lineAsks().at(-1)!.fail()
  await settle()
  store.set(meAtom, 'bob')
  leaveRoom()
  hang = () => false
  await enter(server)
  const before = lineAsks().length
  await pass(60_000)
  assert.equal(lineAsks().length, before)
})

const running = (first: boolean) => lineAsks().filter((ask) => !ask.over && ask.first === first)
const only = (first: boolean) => {
  const [ask, ...more] = running(first)
  assert.ok(ask && more.length === 0, `one ask ${first ? 'for the first lines' : 'for the gap'} is on its way`)
  return ask
}
async function backWithNewChannel(lines: number[]) {
  await enter()
  hang = () => true
  link(false)
  await pass(100)
  roomChannels = [channelOf('general', true), channelOf('staff')]
  pages = { general: lines, staff: [7, 8] }
  link(true)
  await settle()
}

for (const [what, late] of [['answers late', 'answer'], ['is lost', 'fail'], ['hangs', null]] as const)
  test(`the link is back and a channel is new: the ask for the new channel answers first, the one for the gap ${what}, nothing stays missing`, async () => {
    await backWithNewChannel(range(1, 300))
    const gap = only(false)
    only(true).answer()
    await settle()
    if (late) gap[late]()
    await pass(35_000)
    assert.deepEqual(numbers(), range(201, 300))
    chat().showChannel('staff')
    assert.deepEqual(numbers(), [7, 8])
    assert.equal(waiting(), false)
  })

test('the link is back and a channel is new: lines deleted and said meanwhile are right whichever ask answers first', async () => {
  for (const newFirst of [true, false]) {
    pages = { general: [1, 2, 3] }
    roomChannels = [channelOf('general', true)]
    hang = () => false
    await backWithNewChannel([1, 3, 4])
    const [one, two] = newFirst ? [only(true), only(false)] : [only(false), only(true)]
    one.answer()
    await settle()
    assert.deepEqual(numbers(), [1, 3, 4])
    two.answer()
    await settle()
    assert.deepEqual(numbers(), [1, 3, 4])
    leaveRoom()
    await pass(200)
  }
})

test('an own rename while the ask for the gap runs: the lines of the gap are there', async () => {
  await enter()
  hang = () => true
  link(false)
  await pass(100)
  pages = { general: range(1, 300) }
  link(true)
  await settle()
  const gap = only(false)
  assert.equal(await renameMe('anna', 'secret'), true)
  await settle()
  only(true).answer()
  await settle()
  gap.answer()
  await settle()
  assert.deepEqual(numbers(), range(201, 300))
})

test('a refused ask does not throw away the answer still on its way', async () => {
  await enter()
  hang = () => true
  link(false)
  await pass(100)
  pages = { general: range(1, 300) }
  link(true)
  await settle()
  const gap = only(false)
  reloadLines()
  await settle()
  only(true).refuse()
  await settle()
  gap.answer()
  await settle()
  assert.deepEqual(numbers(), range(201, 300))
})

test('a refused ask does not stop the ask for the gap from being made again', async () => {
  await enter()
  hang = () => true
  link(false)
  await pass(100)
  pages = { general: range(1, 300) }
  link(true)
  await settle()
  reloadLines()
  await settle()
  only(true).refuse()
  hang = () => false
  await pass(35_000)
  assert.deepEqual(numbers(), range(201, 300))
})

test('lines asked for on the press, before a gap: the answer for the gap still counts', async () => {
  server = `hang${++rooms}`
  const off = serverChat(server).join()
  await enter(server)
  leaveRoom()
  hang = () => true
  prefetchRoute(`/groups/${server}`)
  await settle()
  pages = { general: range(1, 300) }
  hear({ type: 'gap', topic: `chat:${server}/general` })
  await settle()
  const gap = only(false)
  enterRoom(server)
  await settle()
  only(true).answer()
  await settle()
  assert.deepEqual(numbers(), [1, 2, 3])
  gap.answer()
  await settle()
  assert.deepEqual(numbers(), range(201, 300))
  off()
})

test('lines asked for on the press: a line said after it is not taken for deleted, one deleted before it is gone', async () => {
  server = `hang${++rooms}`
  const off = serverChat(server).join()
  await enter(server)
  leaveRoom()
  hang = () => true
  pages = { general: [1, 3] }
  prefetchRoute(`/groups/${server}`)
  await settle()
  say(4)
  enterRoom(server)
  await settle()
  only(true).answer()
  await settle()
  assert.deepEqual(numbers(), [1, 3, 4])
  off()
})

test('an ask for reactions that finds new lines files them, so the older ask for them may be dropped', async () => {
  await enter()
  hang = () => true
  pages = { general: [1, 2, 3, 4, 5] }
  hear({ type: 'gap', topic: `chat:${server}/general` })
  await settle()
  const older = only(false)
  link(false)
  await pass(100)
  link(true)
  await settle()
  const newer = running(false).find((ask) => ask !== older)!
  newer.answer()
  await settle()
  older.answer()
  await settle()
  assert.deepEqual(numbers(), [1, 2, 3, 4, 5])
})

test('lines asked for while the link is down do not hide what is said until it is back', async () => {
  await enter()
  link(false)
  await pass(100)
  pages = { general: range(1, 150) }
  reloadLines()
  await settle()
  assert.deepEqual(numbers(), range(51, 150))
  pages = { general: range(1, 400) }
  link(true)
  await settle()
  assert.deepEqual(numbers(), range(301, 400))
})

test('an empty answer does not count as the lines of a channel', async () => {
  await backWithNewChannel(range(1, 300))
  const gap = only(false)
  pages = { general: [], staff: [7, 8] }
  reloadLines()
  await settle()
  running(true).at(-1)!.answer()
  await settle()
  gap.answer()
  await settle()
  assert.deepEqual(numbers(), range(201, 300))
})

const aborted = () => new DOMException('Fetch is aborted', 'AbortError')
for (const [how, reason, words] of [['a lost connection', () => new TypeError('Load failed'), 'could not reach the server'], ['the time limit in Safari', aborted, 'no answer']] as const) {
  test(`older lines cut off halfway by ${how} are a failed ask, not the end of the history`, async () => {
    pages = { general: range(1, 300) }
    await enter()
    hang = (path) => path.startsWith('/chat/')
    const asked = chat().loadOlder()
    await settle()
    asks.at(-1)!.cut(reason())
    await asked
    assert.equal(store.get(chat().noticeAtom)?.words, words)
    hang = () => false
    await pass(4_000)
    await chat().loadOlder()
    assert.equal(numbers()[0], 151)
  })

  test(`a search cut off halfway by ${how} is a failed ask, not nothing found`, async () => {
    await enter()
    hang = (path) => path.endsWith('/search')
    const asked = chat().search('line')
    await settle()
    asks.at(-1)!.cut(reason())
    await asked
    assert.equal(store.get(chat().noticeAtom)?.words, words)
    assert.equal(store.get(chat().resultsAtom), null)
  })
}

const long = { general: range(1, 100).map((n) => n + 1000) }

test('group: lines that keep trickling in for longer than every limit land, are asked for once, then checked once', async () => {
  pages = long
  hang = () => lineAsks().length === 1
  await enter()
  lineAsks()[0]!.trickle(70_000)
  await pass(69_000)
  assert.equal(lineAsks().length, 1)
  assert.equal(lineAsks()[0]!.over, false)
  assert.equal(waiting(), true)
  await pass(1_500)
  assert.deepEqual(numbers(), long.general)
  await pass(60_000)
  assert.deepEqual(lineAsks().map((ask) => ask.first), [true, false])
})

test('group: lines asked for on the press that keep trickling in land, are asked for once, then checked once', async () => {
  pages = long
  hang = () => lineAsks().length === 1
  server = `hang${++rooms}`
  prefetchRoute(`/groups/${server}`)
  await settle()
  lineAsks()[0]!.trickle(70_000)
  await pass(2_000)
  await enter(server)
  await pass(67_000)
  assert.equal(lineAsks().length, 1)
  await pass(2_000)
  assert.deepEqual(numbers(), long.general)
  assert.deepEqual(lineAsks().map((ask) => ask.first), [true, false])
})

test('group: an answer that stops halfway is asked again ten seconds after its last byte, and ends after thirty', async () => {
  pages = long
  hang = () => lineAsks().length === 1
  await enter()
  lineAsks()[0]!.trickle(70_000, 20_000)
  await pass(29_500)
  assert.equal(lineAsks().length, 1)
  await pass(3_000)
  assert.equal(lineAsks().length, 2)
  assert.deepEqual(numbers(), long.general)
  assert.equal(lineAsks()[0]!.over, false)
  await pass(18_000)
  assert.equal(lineAsks()[0]!.over, true)
  assert.equal(notes, 0)
})

test('group: the lines of a gap that trickle in for longer than the limit close the hole, asked for once', async () => {
  await enter()
  hang = () => true
  link(false)
  await pass(100)
  pages = { general: range(1, 300) }
  link(true)
  await settle()
  const before = lineAsks().length
  lineAsks().at(-1)!.trickle(45_000)
  await pass(46_000)
  assert.equal(lineAsks().length, before)
  assert.deepEqual(numbers(), range(201, 300))
})

for (const [what, away] of [
  ['leaving the group', () => leaveRoom()],
  ['opening another group', () => enterRoom(`hang${++rooms}`)]
] as const)
  for (const how of ['open', 'press', 'gap'] as const)
    test(`${what} stops lines still trickling in (${how})`, async () => {
      if (how === 'gap') await enter()
      pages = long
      hang = () => true
      if (how === 'gap') {
        link(false)
        await pass(100)
        link(true)
        await settle()
      } else if (how === 'press') {
        server = `hang${++rooms}`
        prefetchRoute(`/groups/${server}`)
        await settle()
        await enter(server)
      } else await enter()
      const old = lineAsks().at(-1)!
      const path = old.path
      const before = lineAsks().filter((ask) => ask.path === path).length
      old.trickle(70_000)
      await pass(5_000)
      assert.equal(old.over, false)
      away()
      await pass(1_100)
      assert.equal(old.over, true)
      await pass(60_000)
      assert.equal(lineAsks().filter((ask) => ask.path === path).length, before)
    })

test('lines asked for on a press that opened nothing stop trickling in', async () => {
  pages = long
  hang = () => true
  prefetchRoute(`/groups/hang${++rooms}`)
  await settle()
  const [old] = lineAsks()
  old!.trickle(70_000)
  await pass(4_500)
  assert.equal(old!.over, false)
  await pass(2_000)
  assert.equal(old!.over, true)
  await pass(30_000)
  assert.equal(lineAsks().length, 1)
})

for (const [what, from, to] of [
  ['signing out', 'ann', null],
  ['signing in', null, 'ann'],
  ['switching accounts', 'ann', 'bob']
] as const)
  for (const fails of [false, true])
    test(`${what} while the lines trickle in: they stop and never show${fails ? ', also when the new asks fail' : ''}`, async () => {
      store.set(meAtom, from)
      pages = long
      hang = () => true
      await enter()
      const old = lineAsks()[0]!
      old.trickle(70_000)
      await pass(5_000)
      store.set(meAtom, to)
      pages = { general: [7] }
      leaveRoom()
      await enter(server)
      const fresh = lineAsks().slice(1)
      assert.ok(fresh.length > 0)
      if (fails) for (const ask of fresh) ask.fail()
      await pass(1_100)
      assert.equal(old.over, true)
      hang = () => false
      if (!fails) for (const ask of fresh) ask.answer()
      await pass(70_000)
      assert.deepEqual(numbers(), [7])
    })

test('older lines and direct messages that trickle in for longer than the limit land', async () => {
  pages = { general: range(1, 300) }
  await enter()
  hang = (path) => path.startsWith('/chat/') || path === '/api/dm/bob'
  void chat().loadOlder()
  await settle()
  asks.at(-1)!.trickle(45_000)
  openDmWith('bob')
  await settle()
  asks.at(-1)!.trickle(45_000)
  await pass(46_000)
  assert.equal(numbers()[0], 151)
  assert.deepEqual(store.get(dmThreadsAtom).bob?.lines.map((line) => line.id), [1, 2, 3])
})

const searchAsks = () => asks.filter((ask) => ask.path.endsWith('/search'))
const found = () => store.get(chat().resultsAtom)?.map((line) => Number.parseInt(line.id)) ?? null
async function slowSearch(q: string, lines: number[]) {
  pages = { general: lines }
  hang = (path) => path.endsWith('/search')
  void chat().search(q)
  await settle()
  return searchAsks().at(-1)!
}

for (const how of ['answer', 'fail'] as const)
  test(`a search that ${how}s after a newer one changes nothing`, async () => {
    await enter()
    const older = await slowSearch('a', [1])
    const newer = await slowSearch('b', [2])
    newer.answer()
    await settle()
    older[how]()
    await settle()
    assert.deepEqual(found(), [2])
    assert.equal(store.get(chat().resultsForAtom), 'b')
    assert.equal(store.get(chat().noticeAtom), null)
  })

for (const [what, away] of [
  ['the results are closed', async () => chat().clearResults()],
  ['the group is left and opened again', async () => {
    leaveRoom()
    await enter(server)
  }],
  ['the account is switched', async () => {
    store.set(meAtom, 'bob')
    await settle()
  }]
] as const) {
  for (const how of ['answer', 'fail'] as const)
    test(`a search that ${how}s after ${what} changes nothing`, async () => {
      await enter()
      const room = chat()
      const old = await slowSearch('a', [1])
      await away()
      assert.equal(chat(), room)
      old[how]()
      await settle()
      assert.equal(found(), null)
      assert.equal(store.get(chat().resultsForAtom), '')
      assert.equal(store.get(chat().noticeAtom), null)
    })

  test(`a search still trickling in ends at the next piece after ${what}`, async () => {
    await enter()
    const old = await slowSearch('a', range(1, 100))
    old.trickle(70_000)
    await pass(5_000)
    assert.equal(old.over, false)
    await away()
    await pass(1_100)
    assert.equal(old.over, true)
    assert.equal(found(), null)
    assert.equal(store.get(chat().noticeAtom), null)
  })
}

test('a search still trickling in ends at the next piece after a newer one', async () => {
  await enter()
  const older = await slowSearch('a', range(1, 100))
  older.trickle(70_000)
  await pass(5_000)
  const newer = await slowSearch('b', [2])
  await pass(1_100)
  assert.equal(older.over, true)
  newer.answer()
  await settle()
  assert.deepEqual(found(), [2])
  assert.equal(store.get(chat().noticeAtom), null)
})

for (const [what, change] of [
  ['a reconnect of the same login', async () => chat().reconnect()],
  ['an own rename', async () => assert.equal(await renameMe('anna', 'secret'), true)]
] as const)
  test(`a search running through ${what} still shows its hits`, async () => {
    await enter()
    const old = await slowSearch('a', [1])
    await change()
    await settle()
    hang = () => false
    old.answer()
    await settle()
    assert.deepEqual(found(), [1])
    assert.equal(store.get(chat().resultsForAtom), 'a')
  })
