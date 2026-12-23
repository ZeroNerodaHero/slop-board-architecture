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
  badge: string
  color: string
}
const row = (name: string, open = true): Row => ({ name, public: open, badge: name.toUpperCase(), color: '#3366cc' })
let who: string | null = 'ann'
let every: Row[] = []
let members: Record<string, string[]> = {}
let primary: Record<string, string> = {}
const down = new Set<string>()
const waiting = new Map<string, (() => void)[]>()
let asked: string[] = []

const inside = (name: string) => who !== null && (members[who] ?? []).includes(name)
const answers: Record<string, () => unknown> = {
  '/api/explore': () => ({
    yours: every.filter((g) => inside(g.name)).map((g) => ({ ...g, mine: true, channels: [] })),
    discover: every.filter((g) => g.public && !inside(g.name)).map((g) => ({ ...g, mine: false, channels: [] }))
  }),
  '/api/groups': () => every.filter((g) => g.public || inside(g.name)).map((g) => ({ ...g, mine: inside(g.name), primary: inside(g.name) && primary[who ?? ''] === g.name, made_by: 'cat' }))
}

globalThis.fetch = (async (input: string) => {
  const answer = answers[input]
  if (!answer) return new Response('{}')
  asked.push(input)
  const failed = down.has(input)
  const body = failed ? '{"error":"down"}' : JSON.stringify(answer())
  const line = waiting.get(input)
  if (line) await new Promise<void>((done) => line.push(done))
  return new Response(body, { status: failed ? 500 : 200 })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetMyServers, groupsAtom, groupsLoadedAtom, loadGroups, loadMyServers, myBadgesAtom, myGroupsAtom, myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts')
const { mediaAccessAtom } = await import('../src/infra/media-access.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await new Promise((done) => setImmediate(done))
}
const send = (group: string, what: string, data: object = {}) => port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group, what, ...data } } })
const hear = async (group: string, what: string, data: object = {}) => {
  send(group, what, data)
  await settle()
}
const badge = () => store.get(myGroupsAtom).find((g) => g.primary)?.badge ?? null
const mine = () => store.get(myGroupsAtom).map((g) => g.name)
const sidebar = () => store.get(myServersAtom)?.map((s) => s.name)
const hold = (path: string) => void waiting.set(path, [])
const release = async (path: string) => {
  const line = waiting.get(path) ?? []
  waiting.delete(path)
  line.forEach((done) => done())
  await settle()
}
const become = async (name: string | null) => {
  who = name
  store.set(meAtom, name)
  forgetMyServers()
  await settle()
}
const out = (name: string) => {
  members.ann = members.ann!.filter((g) => g !== name)
}

mock.timers.enable({ apis: ['setInterval'] })
startEvents()

beforeEach(async () => {
  down.clear()
  await release('/api/explore')
  await release('/api/groups')
  every = [row('club'), row('den', false), row('late', false), row('open'), row('bea-only', false)]
  members = { ann: ['club', 'den'], bea: ['bea-only'] }
  primary = { ann: 'club', bea: 'bea-only' }
  queryClient.clear()
  await become(null)
  await become('ann')
  await Promise.all([loadGroups(), loadMyServers()])
  assert.deepEqual([badge(), mine()], ['CLUB', ['club', 'den']])
  asked = []
})

for (const [how, what, data] of [
  ['you leave', 'left', { who: 'ann', by: 'leave', members: 1 }],
  ['you are kicked', 'left', { who: 'ann', by: 'kick', members: 1 }],
  ['you are banned', 'banned', { who: 'ann' }],
  ['it is deleted', 'deleted', {}]
] as const) {
  test(`the badge goes when ${how}, with no ask for the groups`, async () => {
    out('club')
    if (what === 'deleted') every = every.filter((g) => g.name !== 'club')
    await hear('club', what, data)
    assert.deepEqual([badge(), mine(), sidebar()], [null, ['den'], ['den']])
    assert.equal(asked.includes('/api/groups'), false)
  })

  test(`the badge goes when ${how} though nothing can be asked`, async () => {
    down.add('/api/explore').add('/api/groups')
    await hear('club', what, data)
    assert.deepEqual([badge(), mine()], [null, ['den']])
  })

  test(`a groups list asked before ${how} does not bring the badge back`, async () => {
    hold('/api/groups')
    const loading = loadGroups()
    await settle()
    out('club')
    await hear('club', what, data)
    await release('/api/groups')
    await loading
    assert.deepEqual([badge(), mine()], [null, ['den']])
    assert.equal(asked.filter((path) => path === '/api/groups').length, 1)
  })
}

test('a public group you left keeps its place among the open ones and a private one goes', async () => {
  out('club')
  await hear('club', 'left', { who: 'ann' })
  out('den')
  await hear('den', 'left', { who: 'ann' })
  assert.deepEqual(store.get(groupsAtom).map((g) => [g.name, g.mine, g.primary]), [['club', false, false], ['open', false, false]])
})

test('leaving the primary group shows the next one on the profile', async () => {
  out('club')
  await hear('club', 'left', { who: 'ann' })
  assert.deepEqual(store.get(myBadgesAtom).map((g) => g.name), ['den'])
})

test('someone else who joins, leaves or is banned changes nothing', async () => {
  const before = store.get(groupsAtom)
  for (const what of ['joined', 'left', 'banned']) await hear('club', what, { who: 'bob', members: 3 })
  assert.equal(store.get(groupsAtom), before)
  assert.deepEqual(asked, [])
})

for (const name of ['late', 'open']) {
  test(`"${name}" joined in another tab is in your groups once the sidebar shows it, with one request`, async () => {
    members.ann!.push(name)
    await hear(name, 'joined', { who: 'ann' })
    assert.deepEqual([sidebar()?.includes(name), mine().toSorted(), badge()], [true, ['club', 'den', name].toSorted(), 'CLUB'])
    assert.deepEqual(asked, ['/api/explore'])
    assert.equal(store.get(mediaAccessAtom).split('\n').includes(name), true)
  })
}

test('a join whose sidebar ask fails is in your groups when the sidebar gets it later', async () => {
  members.ann!.push('late')
  down.add('/api/explore')
  await hear('late', 'joined', { who: 'ann' })
  assert.deepEqual([sidebar(), mine()], [['club', 'den'], ['club', 'den']])
  down.clear()
  await loadMyServers()
  assert.deepEqual([sidebar(), mine()], [['club', 'den', 'late'], ['club', 'den', 'late']])
})

for (const first of ['/api/groups', '/api/explore']) {
  test(`a groups list asked before a join does not lose it when ${first} answers first`, async () => {
    hold('/api/groups')
    hold('/api/explore')
    const loading = loadGroups()
    await settle()
    members.ann!.push('late')
    await hear('late', 'joined', { who: 'ann' })
    await release(first)
    await release(first === '/api/groups' ? '/api/explore' : '/api/groups')
    await loading
    assert.deepEqual([sidebar(), mine()], [['club', 'den', 'late'], ['club', 'den', 'late']])
    assert.deepEqual(asked, ['/api/groups', '/api/explore'])
  })
}

test('a group left and joined again is yours but no longer the primary one', async () => {
  out('club')
  primary = {}
  await hear('club', 'left', { who: 'ann' })
  members.ann!.push('club')
  await hear('club', 'joined', { who: 'ann' })
  assert.deepEqual([badge(), mine().toSorted()], [null, ['club', 'den']])
})

test('a list asked after the join is taken as it is', async () => {
  members.ann!.push('late')
  await hear('late', 'joined', { who: 'ann' })
  out('late')
  await loadGroups()
  assert.deepEqual(mine(), ['club', 'den'])
})

test('a join heard before the groups have ever loaded waits for them', async () => {
  await become(null)
  await become('ann')
  down.add('/api/groups')
  await loadGroups()
  members.ann!.push('late')
  await hear('late', 'joined', { who: 'ann' })
  assert.deepEqual([mine(), store.get(groupsLoadedAtom)], [[], false])
  down.clear()
  await loadGroups()
  assert.deepEqual([badge(), mine()], ['CLUB', ['club', 'den', 'late']])
})

for (const next of ['bea', null]) {
  for (const fails of [false, true]) {
    test(`a join and lists still loading never reach ${next ?? 'a signed out page'}${fails ? ' when they fail' : ''}`, async () => {
      hold('/api/groups')
      hold('/api/explore')
      if (fails) down.add('/api/groups').add('/api/explore')
      const loading = loadGroups()
      members.ann!.push('late')
      await hear('late', 'joined', { who: 'ann' })
      down.clear()
      await become(next)
      await release('/api/groups')
      await release('/api/explore')
      await loading
      assert.deepEqual([badge(), mine(), sidebar()], [null, [], undefined])
      await Promise.all([loadGroups(), loadMyServers()])
      assert.deepEqual([badge(), mine()], next ? ['BEA-ONLY', ['bea-only']] : [null, []])
      await hear('late', 'left', { who: 'ann' })
      assert.deepEqual([badge(), mine()], next ? ['BEA-ONLY', ['bea-only']] : [null, []])
      await become('ann')
      await Promise.all([loadGroups(), loadMyServers()])
      assert.deepEqual([badge(), mine()], ['CLUB', ['club', 'den', 'late']])
    })
  }
}

test('what one account heard is forgotten when the next one is in the same group', async () => {
  members.bea!.push('club')
  primary.bea = 'club'
  out('club')
  hold('/api/groups')
  const old = loadGroups()
  await hear('club', 'left', { who: 'ann' })
  await become('bea')
  await release('/api/groups')
  await old
  await Promise.all([loadGroups(), loadMyServers()])
  assert.deepEqual([badge(), mine()], ['CLUB', ['club', 'bea-only']])
})
