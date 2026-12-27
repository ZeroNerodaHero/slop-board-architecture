import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

import { event, hold, leave, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

const KIDS = ({ children }: { children: unknown }) => children
await setStage(
  [
    [/PageFrame\.tsx$/, `export const PageFrame = ${KIDS}`],
    [/Carousel\.tsx$/, `export const Carousel = ${KIDS}`],
    [/Skeleton\.tsx$/, "export const Skeleton = () => { shows('loading'); return null }"],
    [/GroupMark\.tsx$/, 'export const GroupMark = ({ name }) => { shows(`featured ${name}`); return null }'],
    [/GroupSquare\.tsx$/, "export const GROUP_SQUARE_BOX = ''; export const GroupSquare = ({ server }) => { shows(`${server.mine ? 'yours' : 'discover'} ${server.name}`); return null }"]
  ],
  '/groups',
  /ExplorePage\.tsx$/
)

const { flushSync } = await import('react-dom')
const { ExplorePage } = await import('../src/app/explore/ExplorePage.tsx')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const servers = await import('../src/infra/atoms/groups-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const EXPLORE = ['explore']
const group = (name: string, mine: boolean, more: object = {}) => ({ name, slug: name, title: name, badge: 'AB', color: '#112233', about: '', members: 3, mine, public: true, adult: false, channels: [], ...more })
let yours: object[] = []
let discover: object[] = []
stage.answer = (path) => says(200, path === '/api/explore' ? { yours, discover, groups_per_owner: 2 } : path === '/api/me' ? { id: 'ann', name: 'ann' } : {})
const drawn = () => [...stage.shown].sort()
const hear = (name: string, what: string, data: object) => flushSync(() => event({ kind: 'frame', frame: { type: 'group', group: name, what, ...data } }))
const arrive = async () => {
  await openPage('/groups', { '/groups': ExplorePage })
  await pass(500)
}

startEvents()

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })
  store.set(auth.meAtom, 'ann')
  yours = [group('mine', true, { members: 9 })]
  discover = [group('open', false)]
})

afterEach(async () => {
  await release([])
  leave()
  queryClient.clear()
  servers.forgetMyServers()
  store.set(auth.meAtom, undefined)
  await pass(100)
  mock.timers.reset()
})

after(() => void setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref())

test('discover and the featured group skip an adult row, and yours keeps your own', async () => {
  yours = [group('mine', true, { members: 9 }), group('club', true, { adult: true })]
  discover = [group('open', false), group('late', false, { adult: true, members: 90 }), group('shut', false, { public: false, members: 90 })]
  await arrive()
  assert.deepEqual(drawn(), ['discover open', 'featured mine', 'yours club', 'yours mine'])
})

test('your own adult group can still be the featured one', async () => {
  yours = [group('mine', true, { members: 9, adult: true })]
  await arrive()
  assert.deepEqual(drawn(), ['discover open', 'featured mine', 'yours mine'])
})

for (const [what, marks] of [['adult', { adult: true }], ['access', { public: false }]] as const)
  test(`a group you left goes from discover when it turns ${what === 'adult' ? 'adult' : 'private'}`, async () => {
    yours = [group('mine', true, { members: 9 }), group('club', true, { members: 5 })]
    await arrive()
    const line = hold()
    hear('club', 'left', { who: 'ann', by: 'leave', members: 4 })
    await pass(100)
    assert.deepEqual(drawn(), ['discover club', 'discover open', 'featured mine', 'yours mine'])
    hear('club', what, marks)
    await pass(100)
    assert.deepEqual(drawn(), ['discover open', 'featured mine', 'yours mine'])
    yours = [group('mine', true, { members: 9 })]
    await release(line)
    await pass(500)
    assert.deepEqual(drawn(), ['discover open', 'featured mine', 'yours mine'])
  })

test('an answer that belongs to someone else is not drawn', async () => {
  const line = hold()
  for (const whose of [servers.exploreViewer() - 1, undefined]) {
    queryClient.setQueryData(EXPLORE, { yours: [group('secret', true)], discover, groups_per_owner: 2, whose })
    await arrive()
    assert.deepEqual(drawn(), ['loading'])
    leave()
  }
  await arrive()
  await release(line)
  await pass(500)
  assert.deepEqual(drawn(), ['discover open', 'featured mine', 'yours mine'])
})

for (const [held, keeps] of [[[], true], [[group('secret', true)], false]] as const)
  test(`while a visitor signs in the signed out answer ${keeps ? 'stays' : 'is not drawn if it holds a group of somebody'}`, async () => {
    store.set(auth.meAtom, null)
    const mine = yours
    yours = [...held]
    await arrive()
    const line = hold()
    yours = mine
    flushSync(() => store.set(auth.meAtom, 'ann'))
    await pass(100)
    assert.deepEqual(drawn(), keeps ? ['discover open', 'featured open'] : ['loading'])
    await release(line)
    await pass(500)
    assert.deepEqual(drawn(), ['discover open', 'featured mine', 'yours mine'])
  })

test('when one person follows another, the answer before is not drawn', async () => {
  await arrive()
  const line = hold()
  yours = [group('bobs', true, { members: 9 })]
  flushSync(() => store.set(auth.meAtom, 'bob'))
  await pass(100)
  assert.deepEqual(drawn(), ['loading'])
  await release(line)
  await pass(500)
  assert.deepEqual(drawn(), ['discover open', 'featured bobs', 'yours bobs'])
})
