import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'

await import('./alias.ts')
const { pass, startClock } = await import('./clock.ts')

const SPREAD_MS = 3_000

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })
const phase = (name: string) => port.onmessage?.({ data: { kind: 'phase', phase: name } })

const group = (name: string) => ({ name, badge: 'tag', color: '#3fb950', public: false, mine: true })
let who = 'ann'
let yours: Record<string, string[]> = {}
let status = 200
let held: (() => void)[] | null = null
let asked: string[] = []
let running: Record<string, number> = {}
let together = 0

globalThis.fetch = (async (path: string) => {
  if (path !== '/api/explore' && path !== '/api/groups') return new Response('{}')
  asked.push(path)
  running[path] = (running[path] ?? 0) + 1
  together = Math.max(together, running[path])
  const list = (yours[who] ?? []).map(group)
  const answer = status === 200 ? JSON.stringify(path === '/api/groups' ? list : { yours: list, discover: [] }) : '{"error":"down"}'
  const code = status
  const line = held
  if (line) await new Promise<void>((done) => line.push(done))
  running[path] -= 1
  return new Response(answer, { status: code })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const groups = await import('../src/infra/atoms/groups-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

const sidebar = () => store.get(groups.myServersAtom)?.map((s) => s.name)
const mine = () => store.get(groups.myGroupsAtom).map((g) => g.name)
const asks = (path: string) => asked.filter((one) => one === path).length
const counts = () => [asks('/api/explore'), asks('/api/groups')]
const release = async () => {
  const line = held ?? []
  held = null
  line.forEach((done) => done())
  await pass(20)
}
const load = async () => {
  void groups.loadMyServers()
  void groups.loadGroups()
  await pass(20)
}
const become = async (name: string | null) => {
  who = name ?? 'guest'
  store.set(meAtom, name)
  groups.forgetMyServers()
  await pass(20)
}
const drop = async () => {
  phase('closed')
  await pass(20)
}
const reopen = async (ms = SPREAD_MS) => {
  phase('open')
  await pass(ms)
}

startClock()
startEvents()

yours = { ann: ['club', 'den'] }
await become('ann')
await load()
await reopen(SPREAD_MS * 2)
const firstOpen = counts()

test('the first time the link opens asks for nothing more', () => assert.deepEqual(firstOpen, [1, 1]))

beforeEach(async () => {
  mock.restoreAll()
  await release()
  status = 200
  yours = { ann: ['club', 'den'], bea: ['bea-only'] }
  store.set(viewerUnsureAtom, false)
  queryClient.clear()
  await become('ann')
  await load()
  phase('open')
  await pass(SPREAD_MS * 2)
  asked = []
  running = {}
  together = 0
})

for (const [what, now] of [
  ['left, was removed from or that was deleted', ['den']],
  ['joined elsewhere', ['club', 'den', 'late']]
] as const) {
  test(`a group you ${what} while the page was offline is right once the link is back`, async () => {
    await drop()
    yours.ann = [...now]
    await pass(60_000)
    assert.deepEqual(counts(), [0, 0])
    await reopen()
    assert.deepEqual([sidebar(), mine(), counts()], [now, now, [1, 1]])
  })
}

test('the groups page is asked for with the same request as the sidebar', async () => {
  await queryClient.fetchQuery({ queryKey: ['explore'], queryFn: groups.loadExplore })
  const { QueryObserver } = await import('@tanstack/react-query')
  const stop = new QueryObserver(queryClient, { queryKey: ['explore'], queryFn: groups.loadExplore, staleTime: Infinity }).subscribe(() => undefined)
  asked = []
  await drop()
  yours.ann = ['den']
  await reopen()
  stop()
  const shown = queryClient.getQueryData<{ yours: { name: string }[] }>(['explore'])?.yours.map((g) => g.name)
  assert.deepEqual([shown, sidebar(), counts()], [['den'], ['den'], [1, 1]])
})

test('pages that come back together do not all ask at once', async () => {
  mock.method(Math, 'random', () => 0.9)
  await drop()
  await reopen(SPREAD_MS * 0.9 - 50)
  assert.deepEqual(counts(), [0, 0])
  await pass(100)
  assert.deepEqual(counts(), [1, 1])
})

test('a link that opens again and again asks once', async () => {
  mock.method(Math, 'random', () => 0.5)
  for (let i = 0; i < 4; i += 1) {
    await drop()
    await reopen(200)
  }
  await pass(SPREAD_MS)
  assert.deepEqual(counts(), [1, 1])
})

test('lists read after the link came back are not asked for again', async () => {
  mock.method(Math, 'random', () => 0.9)
  await drop()
  yours.ann = ['den']
  await reopen(100)
  await load()
  await pass(SPREAD_MS)
  assert.deepEqual([sidebar(), mine(), counts()], [['den'], ['den'], [1, 1]])
})

test('a sidebar list asked for before the link came back is read again after it, never beside it', async () => {
  held = []
  void groups.loadMyServers()
  await pass(20)
  await drop()
  yours.ann = ['den']
  await reopen()
  assert.equal(asks('/api/explore'), 1)
  await release()
  assert.deepEqual([sidebar(), asks('/api/explore')], [['den'], 2])
})

test('an older groups answer never lands over the newer one', async () => {
  held = []
  const older = held
  void groups.loadGroups()
  await pass(20)
  held = null
  await drop()
  yours.ann = ['den']
  await reopen()
  assert.deepEqual(mine(), ['den'])
  older.forEach((done) => done())
  await pass(20)
  assert.deepEqual(mine(), ['den'])
})

test('a refresh that fails keeps every list as it was and says nothing', async () => {
  mock.method(Math, 'random', () => 0.9)
  status = 503
  await drop()
  await reopen()
  assert.deepEqual(counts(), [1, 1])
  assert.deepEqual([sidebar(), mine()], [['club', 'den'], ['club', 'den']])
  assert.deepEqual([store.get(groups.groupsLoadedAtom), store.get(groups.groupsStatusAtom)], [true, ''])
})

test('a list that could not load is there after the link is back, with its error gone', async () => {
  status = 503
  await groups.loadGroups()
  assert.deepEqual([store.get(groups.groupsLoadedAtom), store.get(groups.groupsStatusAtom)], [false, 'not loaded: down'])
  status = 200
  await drop()
  await reopen()
  assert.deepEqual([store.get(groups.groupsLoadedAtom), store.get(groups.groupsStatusAtom), mine()], [true, '', ['club', 'den']])
})

test('a signed out page asks for nothing', async () => {
  await become(null)
  asked = []
  await drop()
  await reopen(SPREAD_MS * 2)
  assert.deepEqual(counts(), [0, 0])
})

test('nothing is asked while it is unsure who is signed in', async () => {
  await drop()
  store.set(viewerUnsureAtom, true)
  yours.ann = ['den']
  await reopen(SPREAD_MS * 2)
  assert.deepEqual(counts(), [0, 0])
  store.set(viewerUnsureAtom, false)
  await pass(20)
  assert.deepEqual([sidebar(), counts()], [['den'], [1, 1]])
})

for (const next of ['bea', null]) {
  const then = next ? ['bea-only'] : []
  const name = next ?? 'a signed out page'

  test(`a refresh still waiting its turn is dropped for ${name}`, async () => {
    mock.method(Math, 'random', () => 0.9)
    await drop()
    await reopen(100)
    await become(next)
    asked = []
    await pass(SPREAD_MS * 2)
    assert.deepEqual(counts(), [0, 0])
  })

  for (const fails of [false, true]) {
    test(`a refresh still running never reaches ${name}${fails ? ' when it fails' : ''}`, async () => {
      held = []
      status = fails ? 503 : 200
      await drop()
      await reopen()
      assert.deepEqual(counts(), [1, 1])
      const late = held
      held = null
      status = 200
      await become(next)
      await load()
      assert.deepEqual([sidebar(), mine()], [then, then])
      late.forEach((done) => done())
      await pass(100)
      assert.deepEqual([sidebar(), mine(), store.get(groups.groupsLoadedAtom)], [then, then, true])
      assert.equal(store.get(groups.groupsStatusAtom), '')
    })
  }
}
