import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'

await import('./alias.ts')
const { startClock } = await import('./clock.ts')

const pass = async (ms: number) => {
  const step = ms >= 20_000 ? 250 : ms > 1_000 ? 100 : 10
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left))
    for (let i = 0; i < 4; i += 1) await new Promise((next) => setImmediate(next))
  }
}

const SPREAD_MS = 3_000
const SLOW_MS = 10_000
const LISTS = ['/api/explore', '/api/groups'] as const
type List = (typeof LISTS)[number]

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const kept = new Map<string, string>()
const localStorage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
const win = new EventTarget()
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) })
AbortSignal.timeout = (ms: number) => {
  const cut = new AbortController()
  setTimeout(() => cut.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
  return cut.signal
}

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })
const phase = (name: string) => port.onmessage?.({ data: { kind: 'phase', phase: name } })
const hear = async (group: string, what: string, data: object = {}) => {
  port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group, what, ...data } } })
  await pass(20)
}

interface Ask {
  path: string
  who: string
  at: number
  open: boolean
  cache: RequestCache | undefined
  answer: () => Promise<void>
}
const row = (name: string) => ({ name, badge: 'tag', color: '#3fb950', public: false, mine: true, favorite: stars.has(name), muted: mutes[name] ?? [], channels: [{ name: 'general' }] })
const stars = new Set<string>()
let mutes: Record<string, string[]> = {}
let who = 'ann'
let yours: Record<string, string[]> = {}
let down = new Set<string>()
let hung = new Set<string>()
let asks: Ask[] = []
let presses: ((status?: number) => Promise<void>)[] = []
let takesMs = 0

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (/\/(favorite|mute)$/.test(path)) return new Promise<Response>((done) => presses.push(async (status = 204) => {
    done(new Response(status === 204 ? null : '{}', { status }))
    await pass(20)
  }))
  if (!LISTS.includes(path as List)) return new Response('{}')
  const rows = (yours[who] ?? []).map(row)
  const failed = down.has(path)
  const reply = () => (failed ? new Response('{"error":"down"}', { status: 502 }) : new Response(JSON.stringify(path === '/api/groups' ? rows : { yours: rows, discover: [] })))
  let answer: () => void = () => undefined
  const ask: Ask = { path, who, at: Date.now(), open: true, cache: init?.cache, answer: async () => {
    answer()
    await pass(20)
  } }
  asks.push(ask)
  const waits = hung.has(path)
  try {
    if (takesMs > 0) await new Promise((done) => setTimeout(done, takesMs))
    if (waits)
      await new Promise<void>((done, fail) => {
        answer = done
        init?.signal?.addEventListener('abort', () => fail(init.signal?.reason))
      })
    return reply()
  } finally {
    ask.open = false
  }
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const lists = await import('../src/infra/atoms/groups-atoms.ts')
const { roomAtom, setChannelMuted } = await import('../src/infra/atoms/room-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')

const sidebar = () => store.get(lists.myServersAtom)?.map((s) => s.name)
const badges = () => store.get(lists.myGroupsAtom).map((g) => g.name)
const shown = (path: List) => (path === '/api/explore' ? sidebar() : badges())
const asked = (path: List) => asks.filter((ask) => ask.path === path)
const counts = () => LISTS.map((path) => asked(path).length)
const starred = () => [store.get(lists.groupsAtom), store.get(lists.myServersAtom) ?? []].map((list) => list.filter((g) => g.favorite).map((g) => g.name))
const load = async () => {
  void lists.loadGroups()
  void lists.loadMyServers(lists.SERVERS_FRESH_MS)
  await pass(20)
}
const become = async (name: string | null) => {
  who = name ?? 'guest'
  store.set(meAtom, name)
  lists.forgetMyServers()
  if (name) await load()
}
const comeBack = async () => {
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  await pass(SPREAD_MS)
}

startClock()
startEvents()
phase('connecting')

yours = { ann: ['club'] }
await become('ann')
yours.ann = ['club', 'late']
await pass(6_000)
phase('open')
await pass(SPREAD_MS * 2)
const lateLink = [sidebar(), badges(), counts()]
await pass(60_000)
const lateLinkAtRest = counts()

beforeEach(async () => {
  mock.restoreAll()
  page.visibilityState = 'visible'
  down.clear()
  hung.clear()
  takesMs = 0
  stars.clear()
  mutes = {}
  yours = { ann: ['club', 'den'], bea: ['bea-only'] }
  presses = []
  store.set(roomAtom, null)
  store.set(viewerUnsureAtom, false)
  queryClient.clear()
  await become(null)
  await pass(SLOW_MS + SPREAD_MS)
  asks = []
})

test('a group joined before the first live connection shows once it opens, with one more ask', () => {
  assert.deepEqual(lateLink, [['club', 'late'], ['club', 'late'], [2, 2]])
  assert.deepEqual(lateLinkAtRest, [2, 2])
})

test('a normal page load asks once for each list', async () => {
  await become('ann')
  await pass(60_000)
  assert.deepEqual([sidebar(), badges(), counts()], [['club', 'den'], ['club', 'den'], [1, 1]])
})

for (const path of LISTS) {
  for (const away of [8_000, 60_000]) {
    test(`${path} away for ${away / 1000} s comes back on its own`, async () => {
      down.add(path)
      await become('ann')
      await pass(away)
      down.clear()
      await pass(40_000)
      assert.deepEqual(shown(path), ['club', 'den'])
      const total = asked(path).length
      await pass(60_000)
      assert.equal(asked(path).length, total)
    })
  }

  test(`${path} that stays down is asked less and less often, at another moment in every tab`, async () => {
    down.add(path)
    const firsts: number[] = []
    for (const chance of [0, 0.99]) {
      mock.method(Math, 'random', () => chance)
      asks = []
      await become('ann')
      await pass(130_000)
      const times = asked(path).map((ask) => ask.at)
      assert.ok(times.length >= 8 && times.length <= 13, `${times.length} asks in two minutes`)
      assert.ok(times.at(-1)! - times.at(-2)! >= 20_000)
      firsts.push(times[1]! - times[0]!)
      await become(null)
    }
    assert.ok(firsts[1]! > firsts[0]!, `${firsts}`)
  })

  test(`${path} that failed is not asked for by a hidden page, and once when it is looked at`, async () => {
    down.add(path)
    await become('ann')
    page.visibilityState = 'hidden'
    asks = []
    await pass(60_000)
    assert.deepEqual(counts(), [0, 0])
    down.clear()
    await comeBack()
    assert.deepEqual([shown(path), asked(path).length], [['club', 'den'], 1])
  })

  test(`${path} that never answers does not keep a later ask away`, async () => {
    hung.add(path)
    await become('ann')
    hung.clear()
    await pass(SLOW_MS + 1_000)
    assert.deepEqual([shown(path), asked(path).length], [['club', 'den'], 2])
    assert.deepEqual(asked(path).map((ask) => ask.cache), [undefined, 'no-store'])
    await pass(60_000)
    assert.equal(asked(path).length, 2)
  })

  test(`${path} on a slow line: the first answer is shown though it took longer, and nothing is asked after it`, async () => {
    hung.add(path)
    await become('ann')
    await pass(SLOW_MS + 2_000)
    assert.equal(asked(path).length, 2)
    await asked(path)[0]!.answer()
    assert.deepEqual(shown(path), ['club', 'den'])
    await asked(path)[1]!.answer()
    await pass(60_000)
    assert.equal(asked(path).length, 2)
  })

  test(`${path} on a line where every answer takes 12 s: two asks and no more`, async () => {
    takesMs = 12_000
    await become('ann')
    await pass(13_000)
    assert.deepEqual(shown(path), ['club', 'den'])
    await pass(60_000)
    assert.equal(asked(path).length, 2)
  })

  test(`${path}: a late older answer never replaces a newer one`, async () => {
    hung.add(path)
    await become('ann')
    hung.clear()
    yours.ann = ['den']
    await pass(SLOW_MS + 1_000)
    assert.deepEqual(shown(path), ['den'])
    await asked(path)[0]!.answer()
    assert.deepEqual([shown(path), asked(path).length], [['den'], 2])
  })

  test(`${path} never answering at all leaves only a few asks open`, async () => {
    hung.add(path)
    await become('ann')
    await pass(150_000)
    assert.ok(asked(path).length <= 10, `${asked(path).length} asks`)
    assert.ok(asked(path).filter((ask) => ask.open).length <= 4, `${asked(path).filter((ask) => ask.open).length} open`)
  })

  for (const next of ['bea', null]) {
    const name = next ?? 'a signed out page'
    const theirs = next ? ['bea-only'] : []

    test(`${path} that failed for one account is asked again only for ${name}`, async () => {
      down.add(path)
      await become('ann')
      down.clear()
      await become(next)
      asks = []
      await pass(60_000)
      assert.deepEqual([shown(path) ?? [], asks.length], [theirs, 0])
    })

    for (const how of ['answers', 'fails'] as const) {
      test(`${path} asked again for one account and still running ${how} after the switch: ${name} sees nothing of it`, async () => {
        down.add(path)
        await become('ann')
        down.clear()
        hung.add(path)
        await pass(1_000)
        const second = asked(path)[1]!
        assert.equal(second.open, true)
        if (how === 'fails') down.add(path)
        hung.clear()
        down.clear()
        const seen: string[] = []
        const stops = [lists.myServersAtom, lists.groupsAtom].map((list) => store.sub(list, () => seen.push(...(store.get(list) ?? []).filter((g) => g.mine).map((g) => g.name))))
        await become(next)
        await second.answer()
        await pass(60_000)
        stops.forEach((stop) => stop())
        assert.deepEqual([shown(path) ?? [], seen.filter((g) => g !== 'bea-only')], [theirs, []])
      })
    }

    test(`${path} failing for ${name} after a switch shows nothing of the account before`, async () => {
      await become('ann')
      down.add(path)
      await become(next)
      void lists.loadGroups()
      await pass(20_000)
      assert.deepEqual(shown(path) ?? [], [])
      down.clear()
      await pass(40_000)
      assert.deepEqual(shown(path) ?? [], theirs)
    })
  }

  test(`${path} asked again while another tab signs in as someone else is not shown until it is sure who is here`, async () => {
    down.add(path)
    await become('ann')
    down.clear()
    hung.add(path)
    who = 'bea'
    await pass(1_000)
    hung.clear()
    tellLogin('in')
    store.set(viewerUnsureAtom, true)
    await asked(path)[1]!.answer()
    await pass(60_000)
    assert.deepEqual(shown(path), [])
    who = 'ann'
    store.set(viewerUnsureAtom, false)
    await pass(SPREAD_MS)
    assert.deepEqual(shown(path), ['club', 'den'])
    assert.ok(asked(path).length <= 4, `${asked(path).length} asks`)
  })
}

test('a signed out page asks for its groups once though they fail, whatever comes back', async () => {
  down.add('/api/groups')
  void lists.loadGroups()
  await pass(60_000)
  for (const type of ['focus', 'online', 'pageshow']) win.dispatchEvent(new Event(type))
  await comeBack()
  assert.deepEqual(counts(), [0, 1])
})

for (const [where, join] of [
  ['here', async () => {
    await lists.joinGroup('late')
  }],
  ['in another tab', () => hear('late', 'joined', { who: 'ann' })]
] as const) {
  test(`a group joined ${where} shows though the refresh after it fails`, async () => {
    await become('ann')
    asks = []
    yours.ann = ['club', 'den', 'late']
    down.add('/api/explore').add('/api/groups')
    const joined = join()
    await pass(200)
    assert.deepEqual(sidebar(), ['club', 'den'])
    down.clear()
    await pass(30_000)
    await joined
    assert.deepEqual([sidebar(), badges()], [['club', 'den', 'late'], ['club', 'den', 'late']])
    const total = asks.length
    await pass(60_000)
    assert.equal(asks.length, total)
  })
}

test('the newer of two asks for your groups fails and the older one lands: shown, its error gone, and asked once more', async () => {
  hung.add('/api/groups')
  await become('ann')
  hung.clear()
  down.add('/api/groups')
  await lists.loadGroups()
  assert.deepEqual([store.get(lists.groupsLoadedAtom), store.get(lists.groupsStatusAtom)], [false, 'not loaded: down'])
  down.clear()
  await asked('/api/groups')[0]!.answer()
  assert.deepEqual([badges(), store.get(lists.groupsLoadedAtom), store.get(lists.groupsStatusAtom)], [['club', 'den'], true, ''])
  await pass(60_000)
  assert.equal(asked('/api/groups').length, 3)
})

for (const first of ['the press is stored', 'the older answers land'] as const) {
  test(`a star pressed while both lists load stays when ${first} first`, async () => {
    await become('ann')
    hung.add('/api/explore').add('/api/groups')
    asks = []
    void lists.loadGroups()
    void lists.loadMyServers()
    await pass(20)
    hung.clear()
    const old = [...asks]
    void lists.setGroupFavorite('den', true)
    await pass(20)
    const seen: string[][] = []
    const stops = [lists.myServersAtom, lists.groupsAtom].map((list) => store.sub(list, () => seen.push((store.get(list) ?? []).filter((g) => g.favorite).map((g) => g.name))))
    const stores = async () => {
      stars.add('den')
      await presses[0]!()
    }
    if (first === 'the press is stored') await stores()
    for (const ask of old) await ask.answer()
    if (first !== 'the press is stored') await stores()
    await pass(1_000)
    stops.forEach((stop) => stop())
    assert.deepEqual([starred(), seen.every((names) => names.includes('den'))], [[['den'], ['den']], true])
  })
}

test('a star the server refuses goes out again, also when the list was shown once more meanwhile', async () => {
  await become('ann')
  await pass(2_000)
  void lists.setGroupFavorite('den', true)
  await pass(20)
  lists.forgetMyServers()
  void lists.loadServers(lists.SERVERS_FRESH_MS)
  await pass(20)
  assert.deepEqual([starred(), asked('/api/explore').length], [[['den'], ['den']], 1])
  await presses[0]!(500)
  assert.deepEqual(starred(), [[], []])
})

test('a star taken away on another device goes out with the next answer', async () => {
  await become('ann')
  void lists.setGroupFavorite('den', true)
  await pass(20)
  stars.add('den')
  await presses[0]!()
  stars.clear()
  await lists.loadGroups()
  await lists.loadMyServers()
  assert.deepEqual(starred(), [[], []])
})

test('a channel muted while the sidebar loads stays muted there', async () => {
  await become('ann')
  store.set(roomAtom, { name: 'club', badge: 'tag', color: '#3fb950', muted: [], channels: [{ name: 'general' }] } as never)
  hung.add('/api/explore')
  asks = []
  void lists.loadMyServers()
  await pass(20)
  hung.clear()
  void setChannelMuted('club', 'general', true)
  await pass(20)
  await asks[0]!.answer()
  await pass(20)
  assert.deepEqual(store.get(lists.myServersAtom)?.find((s) => s.name === 'club')?.muted, ['general'])
})

for (const [takes, fails] of [[200, false], [400, false], [400, true], [6_000, false], [12_000, false]] as const) {
  test(`a busy group whose room changes all the time, answers taking ${takes} ms${fails ? ' and the first one failing' : ''}: the sidebar is there after a few asks`, async () => {
    takesMs = takes
    if (fails) down.add('/api/explore')
    await become('ann')
    for (let spent = 0; spent < 40_000; spent += 300) {
      if (spent >= takes) down.clear()
      store.set(roomAtom, { name: 'club', badge: 'tag', color: '#3fb950', members: spent } as never)
      await pass(300)
    }
    assert.deepEqual(sidebar(), ['club', 'den'])
    assert.ok(asked('/api/explore').length <= 4, `${asked('/api/explore').length} asks`)
  })
}
