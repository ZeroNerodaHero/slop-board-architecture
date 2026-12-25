import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })

interface Row {
  name: string
  public: boolean
}
const group = (name: string, open = true): Row => ({ name, public: open })
let who = 'ann'
let yours: Record<string, Row[]> = {}
let discover: Row[] = []
let status = 200
let held: (() => void)[] | null = null
let asked = 0

globalThis.fetch = (async (path: string) => {
  if (path !== '/api/explore') return new Response('{}')
  asked += 1
  const answer = status === 200 ? JSON.stringify({ yours: yours[who] ?? [], discover }) : '{"error":"down"}'
  const code = status
  const line = held
  if (line) await new Promise<void>((done) => line.push(done))
  return new Response(answer, { status: code })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetMyServers, loadExplore, loadMyServers, myServersAtom, publicServersAtom } = await import('../src/infra/atoms/groups-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

const settle = () => new Promise((done) => setTimeout(done, 10))
const hear = async (name: string, what: string, data: object = {}) => {
  port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group: name, what, ...data } } })
  await settle()
}
const sidebar = () => store.get(myServersAtom)?.map((s) => s.name)
const others = () => store.get(publicServersAtom)?.map((s) => s.name)
const release = async () => {
  const line = held ?? []
  held = null
  line.forEach((done) => done())
  await settle()
}
const become = async (name: string | null) => {
  if (name) who = name
  store.set(meAtom, name)
  forgetMyServers()
  await settle()
}

mock.timers.enable({ apis: ['setInterval'] })
startEvents()

beforeEach(async () => {
  await release()
  status = 200
  yours = { ann: [group('club'), group('den', false)], bea: [group('bea-only', false)] }
  discover = []
  queryClient.clear()
  await become('ann')
  await loadMyServers()
  asked = 0
})

for (const [what, data] of [
  ['left', { who: 'ann' }],
  ['left', { who: 'ann', by: 'kick', members: 4 }],
  ['banned', { who: 'ann' }]
] as const) {
  test(`the sidebar drops a group nobody has open here after ${JSON.stringify({ what, ...data })}`, async () => {
    yours.ann = [group('den', false)]
    discover = [group('club')]
    await hear('club', what, data)
    assert.deepEqual([sidebar(), others(), asked], [['den'], ['club'], 1])
  })

  test(`the sidebar drops the group though the list cannot be read after ${JSON.stringify({ what, ...data })}`, async () => {
    status = 500
    await hear('club', what, data)
    assert.deepEqual(sidebar(), ['den'])
  })
}

test('the sidebar shows a group joined in another tab', async () => {
  yours.ann!.push(group('late', false))
  await hear('late', 'joined', { who: 'ann' })
  assert.deepEqual([sidebar(), asked], [['club', 'den', 'late'], 1])
})

test('a list that cannot be read after a join keeps the groups it has', async () => {
  status = 500
  await hear('late', 'joined', { who: 'ann' })
  assert.deepEqual(sidebar(), ['club', 'den'])
})

test('a deleted group goes from the sidebar with no request at all', async () => {
  yours.ann = [group('den', false)]
  await hear('club', 'deleted')
  assert.deepEqual([sidebar(), asked], [['den'], 0])
})

test('someone else who comes, leaves or is banned changes nothing and asks nothing', async () => {
  for (const what of ['joined', 'left', 'banned']) await hear('club', what, { who: 'bob', members: 3 })
  assert.deepEqual([sidebar(), asked], [['club', 'den'], 0])
})

for (const what of ['left', 'deleted']) {
  test(`a list asked for before "${what}" does not bring the group back`, async () => {
    held = []
    const loading = loadMyServers()
    await settle()
    yours.ann = [group('den', false)]
    await hear('club', what, { who: 'ann' })
    await release()
    await loading
    assert.deepEqual([sidebar(), asked], [['den'], 2])
  })
}

test('the groups page follows too', async () => {
  await queryClient.fetchQuery({ queryKey: ['explore'], queryFn: loadExplore })
  yours.ann = [group('den', false)]
  await hear('club', 'left', { who: 'ann' })
  assert.deepEqual(queryClient.getQueryData<{ yours: Row[] }>(['explore'])?.yours.map((g) => g.name), ['den'])
})

for (const next of ['bea', null]) {
  for (const fails of [false, true]) {
    test(`a list asked for by an event never reaches ${next ?? 'a signed out page'}${fails ? ' when it fails' : ''}`, async () => {
      held = []
      status = fails ? 500 : 200
      yours.ann!.push(group('late', false))
      await hear('late', 'joined', { who: 'ann' })
      status = 200
      await become(next)
      await release()
      assert.equal(sidebar(), undefined)
      await loadMyServers()
      assert.deepEqual(sidebar(), next ? ['bea-only'] : [])
      asked = 0
      await hear('late', 'left', { who: 'ann' })
      assert.deepEqual([sidebar(), asked], [next ? ['bea-only'] : [], 0])
      await become('ann')
      await loadMyServers()
      assert.deepEqual(sidebar(), ['club', 'den', 'late'])
    })
  }
}
