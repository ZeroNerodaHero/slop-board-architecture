import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, go, hold, leave, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

const KIDS = ({ children }: { children: unknown }) => children
await setStage(
  [
    [/PageFrame\.tsx$/, `export const PageFrame = ${KIDS}`],
    [/EmptyBand\.tsx$/, `export const EmptyBand = ${KIDS}`],
    [/\/Button\.tsx$/, 'export const Button = ({ id, onClick }) => { globalThis.buttons[id] = onClick; useEffect(() => () => void delete globalThis.buttons[id], []); return null }'],
    [/MakeGroupDialog\.tsx$/, "export const MakeGroupDialog = ({ onClose }) => { globalThis.closeWindow = onClose; shows('window'); return null }"]
  ],
  '/groups',
  /ExplorePage\.tsx$/
)

const { flushSync } = await import('react-dom')
const { useLocation } = await import('react-router-dom')
const { ExplorePage } = await import('../src/app/explore/ExplorePage.tsx')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const servers = await import('../src/infra/atoms/groups-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { createElement, Fragment, useLayoutEffect } = await import('react')

const PRESSED = { pathname: '/groups', state: { make: true }, key: 'press' }
const buttons: Record<string, () => void> = {}
const entry = { state: null as { key: string } | null }
Object.assign(globalThis, { buttons, history: entry })
let owned: Record<string, string[]> = {}
let who: string | null = 'ann'
let refuses = false
let state: unknown = null
let at = ''
stage.answer = (path) => {
  if (path === '/api/explore') {
    if (refuses) return down
    const yours = (owned[who ?? ''] ?? []).map((name) => ({ name, slug: name, title: name, badge: 'AB', color: '#112233', about: '', members: 1, mine: true, owner: true, public: false, channels: [], muted: [] }))
    return says(200, { yours: yours.map((group, n) => ({ ...group, public: n > 0 })), discover: [], groups_per_owner: 2 })
  }
  if (path === '/api/me') return who ? says(200, { id: who, name: who }) : says(401, { error: 'no' })
  return says(200, {})
}
const Room = () => {
  const here = useLocation()
  useLayoutEffect(() => void ({ state, pathname: at } = here), [here])
  return null
}
const Groups = () => createElement(Fragment, null, createElement(Room), createElement(ExplorePage))
const arrive = async (from: object | string = PRESSED, key = 'press') => {
  entry.state = { key }
  await openPage(from as string, { '/groups': Groups, '/groups/:name': Room })
}
const open = () => stage.shown.includes('window')
const come = async () => {
  await pass(15_000)
  dispatchEvent(new Event('visibilitychange'))
  await pass(500)
}
const become = async (name: string | null) => {
  who = name
  flushSync(() => store.set(auth.meAtom, name))
  await pass(500)
}

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })
  owned = { ann: ['a', 'b'], bob: [] }
  who = 'ann'
  refuses = false
  store.set(auth.meAtom, 'ann')
})

afterEach(async () => {
  await release([])
  leave()
  queryClient.clear()
  servers.forgetMyServers()
  store.set(auth.meAtom, undefined)
  store.set(auth.authDialogAtom, null)
  await pass(100)
  mock.timers.reset()
})

test('at the limit the window does not open later, once a group is deleted', async () => {
  await arrive()
  await pass(500)
  assert.equal(open(), false)
  owned.ann = ['a']
  await come()
  assert.equal(open(), false)
  assert.equal(state, null)
})

test('under the limit the press opens the window, and a closed one stays closed', async () => {
  owned.ann = ['a']
  await arrive()
  await pass(500)
  assert.equal(open(), true)
  flushSync(() => (globalThis as unknown as { closeWindow: () => void }).closeWindow())
  await come()
  assert.equal(open(), false)
  assert.equal(state, null)
})

test('a press right after a deletion waits for the new list and opens the window', async () => {
  await arrive('/groups')
  await pass(500)
  leave()
  owned.ann = ['a']
  const line = hold()
  await arrive()
  await pass(500)
  assert.equal(open(), false)
  assert.deepEqual(state, { make: true })
  await release(line)
  await pass(500)
  assert.equal(open(), true)
})

test('the button on the page opens the window after a deletion there', async () => {
  owned.ann = ['a', 'b']
  await arrive()
  await pass(500)
  owned.ann = []
  await come()
  assert.equal(open(), false)
  flushSync(() => buttons['groups-empty-create']!())
  assert.equal(open(), true)
})

test('a failed refresh of a list at the limit opens nothing later', async () => {
  await arrive('/groups')
  await pass(500)
  leave()
  refuses = true
  await arrive()
  await pass(5_000)
  refuses = false
  owned.ann = ['a']
  await come()
  assert.equal(open(), false)
})

test('a list that never came still opens the window once it does', async () => {
  owned.ann = ['a']
  refuses = true
  await arrive()
  await pass(5_000)
  assert.equal(open(), false)
  refuses = false
  await come()
  assert.equal(open(), true)
})

test('a wish turned down for one account asks nothing of the next', async () => {
  await arrive()
  await pass(500)
  await become(null)
  assert.equal(store.get(auth.authDialogAtom), null)
  await become('bob')
  assert.equal(open(), false)
})

test('an answer that comes after the page moved on leaves the new page alone', async () => {
  await arrive(PRESSED, 'room')
  await pass(500)
  assert.deepEqual(state, { make: true })
  flushSync(() => go('/groups/new'))
  await pass(500)
  assert.equal(at, '/groups/new')
})
