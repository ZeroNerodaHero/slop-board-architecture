import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')
const { pass, startClock } = await import('./clock.ts')

const SPREAD_MS = 3_000
const RETRY_MS = 5_000

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const kept = new Map<string, string>()
const localStorage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
const win = new EventTarget()
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) })

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })
const phase = (name: string) => port.onmessage?.({ data: { kind: 'phase', phase: name } })
const hear = (group: string, what: string, data: object = {}) => port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group, what, ...data } } })

const row = (name: string) => ({ name, badge: 'tag', color: '#3fb950', public: false, mine: true, channels: [] })
let who = 'ann'
let yours: Record<string, string[]> = {}
let failing: 'busy' | 'unreachable' | 'refused' | null = null
let held: (() => void)[] | null = null
let asked = 0

globalThis.fetch = (async (path: string) => {
  if (path !== '/api/explore') return new Response(path === '/api/groups' ? '[]' : '{}')
  asked += 1
  const body = JSON.stringify({ yours: (yours[who] ?? []).map(row), discover: [] })
  const fails = failing
  const line = held
  if (line) await new Promise<void>((done) => line.push(done))
  if (fails === 'unreachable') throw new TypeError('Failed to fetch')
  if (fails) return new Response('{"error":"no"}', { status: fails === 'busy' ? 503 : 403 })
  return new Response(body)
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetMyServers, loadMyServers, myServersAtom, SERVERS_FRESH_MS } = await import('../src/infra/atoms/groups-atoms.ts')
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')

const sidebar = () => store.get(myServersAtom)?.map((s) => s.name)
const answerNext = async () => {
  held?.shift()?.()
  await pass(20)
}
const answerAll = async () => {
  const line = held ?? []
  held = null
  line.forEach((done) => done())
  await pass(20)
}
const become = async (name: string | null) => {
  who = name ?? 'guest'
  store.set(meAtom, name)
  forgetMyServers()
  if (name) void loadMyServers(SERVERS_FRESH_MS)
  await pass(20)
}
const linkReturns = async () => {
  phase('closed')
  await pass(20)
  phase('open')
  await pass(20)
}

startClock()
startEvents()
phase('open')

beforeEach(async () => {
  failing = null
  await answerAll()
  store.set(roomAtom, null)
  store.set(viewerUnsureAtom, false)
  yours = { ann: ['club', 'den'], bea: ['bea-only'] }
  await become(null)
  await pass(RETRY_MS * 8)
  asked = 0
})

test('a page load asks once', async () => {
  await become('ann')
  await pass(60_000)
  assert.deepEqual([sidebar(), asked], [['club', 'den'], 1])
})

for (const how of ['busy', 'unreachable'] as const) {
  test(`a list whose first ask is ${how} comes without touching the sidebar`, async () => {
    failing = how
    await become('ann')
    assert.deepEqual([sidebar(), asked], [[], 1])
    failing = null
    await pass(RETRY_MS)
    assert.deepEqual([sidebar(), asked], [['club', 'den'], 2])
    await pass(60_000)
    assert.equal(asked, 2)
  })
}

test('a list already shown stays while a later ask fails, and is asked again until it lands', async () => {
  await become('ann')
  failing = 'busy'
  yours.ann = ['club', 'den', 'late']
  hear('late', 'joined', { who: 'ann' })
  await pass(20)
  assert.deepEqual([sidebar(), asked], [['club', 'den'], 2])
  failing = null
  await pass(RETRY_MS)
  assert.deepEqual([sidebar(), asked], [['club', 'den', 'late'], 3])
  await pass(60_000)
  assert.equal(asked, 3)
})

test('a server that stays down is asked less and less often, and at once when you come back', async () => {
  failing = 'busy'
  await become('ann')
  await pass(120_000)
  const tries = asked
  assert.ok(tries >= 8 && tries <= 12, `${tries} asks`)
  await pass(5_000)
  failing = null
  win.dispatchEvent(new Event('focus'))
  await pass(RETRY_MS)
  assert.deepEqual(sidebar(), ['club', 'den'])
  assert.ok(asked <= tries + 2, `${asked - tries} more asks`)
})

test('a refusal is not asked again', async () => {
  failing = 'refused'
  await become('ann')
  await pass(60_000)
  assert.deepEqual([sidebar(), asked], [[], 1])
})

test('the first list shows though the link came back while it loaded, and is read once more', async () => {
  held = []
  await become('ann')
  await linkReturns()
  yours.ann = ['den']
  await answerNext()
  assert.deepEqual(sidebar(), ['club', 'den'])
  await answerAll()
  await pass(SPREAD_MS)
  assert.deepEqual([sidebar(), asked], [['den'], 2])
})

test('a link that keeps coming back does not keep the first list away', async () => {
  held = []
  await become('ann')
  for (let i = 0; i < 6; i += 1) {
    await linkReturns()
    await answerNext()
    assert.deepEqual(sidebar(), ['club', 'den'])
  }
})

test('a room that keeps changing does not keep the first list away', async () => {
  held = []
  await become('ann')
  store.set(roomAtom, { name: 'club', color: '#fff', badge: 'tag' } as never)
  await answerNext()
  assert.deepEqual(sidebar(), ['club', 'den'])
})

test('an older answer never replaces a list that is already shown', async () => {
  await become('ann')
  held = []
  void loadMyServers()
  await pass(20)
  yours.ann = ['den']
  hear('club', 'left', { who: 'ann' })
  await linkReturns()
  await answerNext()
  assert.deepEqual(sidebar(), ['den'])
})

for (const [what, now] of [['left', ['den']], ['deleted', ['den']], ['joined', ['club', 'den', 'late']]] as const) {
  test(`a first list asked before "${what}" is not shown`, async () => {
    held = []
    await become('ann')
    yours.ann = [...now]
    hear(what === 'joined' ? 'late' : 'club', what, { who: 'ann' })
    await linkReturns()
    await answerNext()
    assert.equal(sidebar(), undefined)
    await answerAll()
    await pass(SPREAD_MS)
    assert.deepEqual(sidebar(), now)
  })
}

for (const next of ['bea', null]) {
  test(`a first list that the link overtook never reaches ${next ?? 'a signed out page'}`, async () => {
    held = []
    await become('ann')
    await linkReturns()
    const line = held
    held = null
    await become(next)
    const before = sidebar()
    line.forEach((done) => done())
    await pass(RETRY_MS)
    assert.deepEqual([before, sidebar()], next ? [['bea-only'], ['bea-only']] : [undefined, undefined])
  })

  test(`a failed list is not asked again for ${next ?? 'a signed out page'}`, async () => {
    failing = 'busy'
    await become('ann')
    failing = null
    asked = 0
    await become(next)
    await pass(60_000)
    assert.deepEqual([sidebar(), asked], next ? [['bea-only'], 1] : [undefined, 0])
  })
}

test('a first list from before a sign in elsewhere is not shown', async () => {
  held = []
  await become('ann')
  who = 'bea'
  tellLogin('in')
  await linkReturns()
  await answerNext()
  assert.equal(sidebar(), undefined)
})

test('a first list is not shown while it is unsure who is here', async () => {
  held = []
  await become('ann')
  store.set(viewerUnsureAtom, true)
  await linkReturns()
  await answerNext()
  assert.equal(sidebar(), undefined)
})
