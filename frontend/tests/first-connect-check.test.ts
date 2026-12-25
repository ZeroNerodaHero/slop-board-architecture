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
let who: string | null = 'ann'
let words = (id: number) => `line ${id}`
let lines: { id: number; reactions?: Frame[] }[] = []
let pins: number[] = []
let others: Record<string, typeof lines> = {}
let tags = true
const lineOf = ({ id, reactions = [] }: (typeof lines)[number]) => ({ id: `${id}-0`, from: 'bob', text: words(id), at: id, verified: true, groups: [], avatar: null, images: [], reactions })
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

globalThis.fetch = ((input: string | URL | Request) => {
  const { pathname: path, searchParams: query } = new URL(String(input), 'http://local')
  const [said, init] = path.endsWith('/messages') ? linesTo(query) : [JSON.stringify(answerTo(path)), {}]
  return new Promise<Response>((done, fail) => {
    const ask = { path, query, status: init.status ?? 200, size: said?.length ?? 0, who, answer: () => done(new Response(said, init)), fail: () => fail(new TypeError('Failed to fetch')) }
    asks.push(ask)
    if (!hold || !path.endsWith('/messages')) ask.answer()
  })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, pinsTickAtom, reloadRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat, warmServerChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { prefetchRoute } = await import('../src/infra/prefetch.ts')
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
const texts = () => store.get(chat().linesAtom).map((line) => line.text)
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
const warmed = async () => {
  phase(true)
  warmServerChat(server)
  await settle()
  subbed()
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
  asks = []
})
afterEach(async () => {
  leaveRoom()
  await pass(6_000)
})

test('a line deleted between the first lines and the connection goes away, for one more ask', async () => {
  await enter()
  assert.deepEqual(shown(), [1, 2, 3])
  without(2)
  await link()
  assert.deepEqual(shown(), [1, 3])
  await pass(60_000)
  assert.equal(lineAsks().length, 2)
})

test('a reaction added between the first lines and the connection shows', async () => {
  await enter()
  lines[1]!.reactions = [{ emoji: '🔥', count: 1, who: ['cat'] }]
  await link()
  assert.deepEqual(store.get(chat().linesAtom)[1]?.reactions, [{ emoji: '🔥', count: 1, who: ['cat'] }])
  assert.equal(lineAsks().length, 2)
})

test('first lines still on their way when the connection opens show at once, then are checked once', async () => {
  hold = true
  await enter()
  without(2)
  await link()
  assert.equal(lineAsks().length, 1)
  lineAsks()[0]!.answer()
  await settle()
  assert.deepEqual(shown(), [1, 2, 3])
  assert.equal(lineAsks().length, 2)
  lineAsks()[1]!.answer()
  await settle()
  assert.deepEqual(shown(), [1, 3])
  await pass(60_000)
  assert.equal(lineAsks().length, 2)
})

test('lines asked for on the press, before the page listened, are checked once', async () => {
  phase(true)
  prefetchRoute(`/groups/${server}`)
  await settle()
  subbed()
  await settle()
  assert.equal(lineAsks().length, 1)
  without(2)
  await enter()
  assert.deepEqual(shown(), [1, 3])
  await pass(60_000)
  assert.equal(lineAsks().length, 2)
})

test('lines asked for on an open connection are not asked for again', async () => {
  await enter()
  await link()
  leaveRoom()
  await settle()
  asks = []
  await enter()
  assert.deepEqual(shown(), [1, 2, 3])
  await pass(60_000)
  assert.equal(lineAsks().length, 1)
})

test('first lines asked for on a connection opened ahead of the visit are asked for once', async () => {
  await warmed()
  await enter()
  assert.equal(store.get(chat().phaseAtom), 'open')
  assert.deepEqual(shown(), [1, 2, 3])
  await pass(60_000)
  assert.equal(lineAsks().length, 1)
})

test('first lines that failed before the connection are asked for once after it', async () => {
  hold = true
  await enter()
  lineAsks()[0]!.fail()
  await settle()
  hold = false
  without(2)
  await link()
  await pass(60_000)
  assert.deepEqual(shown(), [1, 3])
  assert.equal(lineAsks().length, 2)
})

test('a check that fails leaves the lines and is made again', async () => {
  await enter()
  without(2)
  hold = true
  await link()
  lineAsks()[1]!.fail()
  await settle()
  assert.deepEqual(shown(), [1, 2, 3])
  hold = false
  await pass(40_000)
  assert.deepEqual(shown(), [1, 3])
  assert.equal(lineAsks().length, 3)
})

test('a line that came while the check ran stays', async () => {
  await enter()
  without(2)
  hold = true
  await link()
  hear({ type: 'message', topic: `chat:${server}/general`, ...lineOf({ id: 4 }) })
  lineAsks()[1]!.answer()
  await settle()
  assert.deepEqual(shown(), [1, 3, 4])
})

test('a drop after the first check is checked once, as before', async () => {
  await enter()
  await link()
  await link(false)
  without(2)
  await link()
  assert.deepEqual(shown(), [1, 3])
  await pass(60_000)
  assert.equal(lineAsks().length, 3)
})

for (const [how, back] of [
  ['opens again', async () => {
    await link(false)
    await link()
  }],
  ['resumes', async () => {
    port.onmessage?.({ data: { kind: 'resumed' } })
    await settle()
  }]
] as const) {
  const away = async () => {
    hold = true
    await enter()
    await link()
    assert.equal(store.get(chat().phaseAtom), 'open')
    without(2)
    await back()
    assert.equal(lineAsks().length, 2)
  }

  test(`the link ${how} during the first lines, and they land before the new answer: a line deleted while away goes`, async () => {
    await away()
    lineAsks()[0]!.answer()
    await settle()
    assert.deepEqual(shown(), [1, 2, 3])
    lineAsks()[1]!.answer()
    await settle()
    assert.equal(lineAsks().length, 3)
    lineAsks()[2]!.answer()
    await settle()
    assert.deepEqual(shown(), [1, 3])
    await pass(60_000)
    assert.equal(lineAsks().length, 3)
  })

  test(`the link ${how} during the first lines, and the new answer lands first: nothing more is asked`, async () => {
    await away()
    lineAsks()[1]!.answer()
    await settle()
    lineAsks()[0]!.answer()
    await settle()
    assert.deepEqual(shown(), [1, 3])
    await pass(60_000)
    assert.equal(lineAsks().length, 2)
  })

  const warmAway = async () => {
    await warmed()
    hold = true
    await enter()
    assert.equal(store.get(chat().phaseAtom), 'open')
    assert.equal(lineAsks().length, 1)
    without(2)
    await back()
    assert.equal(lineAsks().length, 2)
  }

  test(`the link ${how} during first lines asked for on an open connection, and they land before the new answer: a line deleted while away goes`, async () => {
    await warmAway()
    for (let i = 0; i < lineAsks().length; i++) {
      lineAsks()[i]!.answer()
      await settle()
    }
    assert.deepEqual(shown(), [1, 3])
    await pass(60_000)
    assert.equal(lineAsks().length, 3)
  })

  test(`the link ${how} during first lines asked for on an open connection, and the new answer lands first: nothing more is asked`, async () => {
    await warmAway()
    lineAsks()[1]!.answer()
    await settle()
    lineAsks()[0]!.answer()
    await settle()
    assert.deepEqual(shown(), [1, 3])
    await pass(60_000)
    assert.equal(lineAsks().length, 2)
  })
}

test('the link opens again twice while the first lines and a check are on their way: the asks end', async () => {
  hold = true
  await enter()
  await link()
  for (let i = 0; i < 2; i++) {
    await link(false)
    await link()
  }
  without(2)
  for (let i = 0; i < lineAsks().length; i++) {
    lineAsks()[i]!.answer()
    await settle()
  }
  await pass(60_000)
  assert.deepEqual(shown(), [1, 3])
  assert.ok(lineAsks().length <= 4, `${lineAsks().length} asks`)
})

const many = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i }))
const sizes = () => lineAsks().map((ask) => [ask.status, ask.size > 0])

test('a load with nothing deleted downloads its lines once: the check after the connection answers nothing', async () => {
  lines = many(1, 100)
  others = { side: many(200, 299), quiet: [] }
  await enter()
  const before = shown()
  assert.equal(before.length, Number(lineAsks()[0]!.query.get('limit')))
  await link()
  assert.deepEqual(sizes(), [[200, true], [204, false]])
  assert.deepEqual(shown(), before)
  await pass(60_000)
  assert.equal(lineAsks().length, 2)
})

test('first lines that land after the connection with nothing deleted are downloaded once', async () => {
  hold = true
  await enter()
  await link()
  lineAsks()[0]!.answer()
  await settle()
  lineAsks()[1]!.answer()
  await settle()
  assert.deepEqual(sizes(), [[200, true], [204, false]])
  assert.deepEqual(shown(), [1, 2, 3])
  await pass(60_000)
  assert.equal(lineAsks().length, 2)
})

test('lines asked for on the press with nothing deleted are downloaded once', async () => {
  phase(true)
  prefetchRoute(`/groups/${server}`)
  await settle()
  subbed()
  await settle()
  await enter()
  assert.deepEqual(sizes(), [[200, true], [204, false]])
  assert.deepEqual(shown(), [1, 2, 3])
})

for (const gone of [28, 60, 100])
  test(`line ${gone} deleted before the connection while a new one came goes away in a full channel`, async () => {
    lines = many(1, 100)
    await enter()
    assert.ok(shown().includes(gone))
    without(gone)
    lines.push({ id: 101 })
    await link()
    assert.deepEqual(sizes(), [[200, true], [200, true]])
    assert.ok(!shown().includes(gone))
    assert.equal(shown().at(-1), 101)
  })

test('a line deleted before the connection in another channel is gone when that channel opens, with nothing more asked', async () => {
  others = { side: many(10, 12) }
  await enter()
  others = { side: [{ id: 10 }, { id: 12 }] }
  await link()
  assert.equal(lineAsks().length, 2)
  chat().showChannel('side')
  assert.deepEqual(shown(), [10, 12])
  await pass(60_000)
  assert.equal(lineAsks().length, 2)
})

test('older lines read before the connection are checked with every line, as before', async () => {
  lines = many(1, 100)
  await enter()
  const first = shown()[0]!
  store.set(chat().linesAtom, [{ ...store.get(chat().linesAtom)[0]!, id: `${first - 1}-0` }, ...store.get(chat().linesAtom)])
  without(first - 1)
  await link()
  assert.equal(lineAsks()[1]!.query.get('seen'), null)
  assert.ok(!shown().includes(first - 1))
})

for (const [what, read, name] of [
  ['older lines', () => void chat().loadOlder(), 'before'],
  ['a jump', () => void chat().openLine('15-0'), 'around']
] as const)
  test(`${what} read before the connection and landing during the check: a deleted line goes, a reaction shows`, async () => {
    const real = globalThis.fetch
    let land = () => {}
    globalThis.fetch = ((input: string, init: RequestInit) => {
      if (!String(input).startsWith('/chat/')) return real(input, init)
      const body = JSON.stringify({ lines: lines.slice(name === 'before' ? 0 : 5, 27).map(lineOf) })
      return new Promise<Response>((done) => (land = () => done(new Response(body))))
    }) as typeof fetch
    try {
      lines = many(1, 100)
      await enter()
      read()
      await settle()
      lines = lines.map((line) => (line.id === 15 ? { id: 15, reactions: [{ emoji: '🔥', count: 1, who: ['cat'] }] } : line))
      without(20)
      hold = true
      await link()
      land()
      await settle()
      hold = false
      lineAsks()[1]!.answer()
      await settle()
      await pass(60_000)
      assert.equal(store.get(chat().linesAtom).find((line) => line.id === '15-0')?.reactions?.length, 1)
      assert.ok(!shown().includes(20))
    } finally {
      globalThis.fetch = real
    }
  })

test('an api that does not mark its lines is asked for every line again', async () => {
  tags = false
  await enter()
  without(2)
  await link()
  assert.deepEqual(lineAsks().map((ask) => [...ask.query.keys()]), [['limit'], []])
  assert.deepEqual(shown(), [1, 3])
})

const viewer = async (name: string | null) => {
  leaveRoom()
  who = name
  store.set(meAtom, name)
  await enter()
}

for (const [what, next] of [['switching accounts', 'cat'], ['signing out', null]] as const)
  for (const oldFails of [false, true])
    for (const newFails of [false, true])
      test(`${what} while the check runs, it ${oldFails ? 'fails' : 'answers'} and the new ask ${newFails ? 'fails' : 'answers'}: its lines never show`, async () => {
        await enter()
        lines = [{ id: 1 }, { id: 4 }]
        words = (id) => `for ann ${id}`
        hold = true
        await link()
        assert.equal(lineAsks().length, 2)
        const [, old] = lineAsks()
        lines = [{ id: 1 }, { id: 5 }]
        words = (id) => `for ${next} ${id}`
        await viewer(next)
        const mine = lineAsks().slice(2)
        assert.ok(mine.length > 0)
        for (const ask of mine) ask[newFails ? 'fail' : 'answer']()
        await settle()
        if (oldFails) old!.fail()
        else old!.answer()
        await settle()
        assert.ok(!texts().includes('for ann 4'))
        hold = false
        await pass(40_000)
        assert.ok(texts().includes(`for ${next} 5`))
        assert.ok(!texts().includes('for ann 4'))
        assert.ok(lineAsks().slice(2).every((ask) => ask.who === next))
      })

test('signing in before the first connection: an answer for nobody never lands, the check is asked as the new viewer', async () => {
  who = null
  store.set(meAtom, null)
  lines = [{ id: 4 }]
  words = () => 'for nobody'
  hold = true
  await enter()
  const [old] = lineAsks()
  lines = [{ id: 1 }, { id: 2 }]
  words = (id) => `for ann ${id}`
  hold = false
  await viewer('ann')
  old!.answer()
  await settle()
  assert.deepEqual(texts(), ['for ann 1', 'for ann 2'])
  without(2)
  await link()
  assert.deepEqual(texts(), ['for ann 1'])
  await pass(40_000)
  assert.deepEqual(lineAsks().map((ask) => ask.who), [null, 'ann', 'ann'])
})

test('an open pinned list is told of a pin taken away before the connection', async () => {
  pins = [1, 2]
  await enter()
  const tick = store.get(pinsTickAtom)
  pins = [1]
  await link()
  assert.deepEqual(store.get(roomAtom)?.pins, { general: ['1-0'] })
  assert.equal(store.get(pinsTickAtom), tick + 1)
})

test('pins that did not change ask nothing of an open list', async () => {
  pins = [1, 2]
  await enter()
  const tick = store.get(pinsTickAtom)
  await link()
  await reloadRoom()
  assert.equal(store.get(pinsTickAtom), tick)
})
