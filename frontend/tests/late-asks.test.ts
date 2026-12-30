import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'

import { leave, openPage, pass, says, setStage, settle, stage } from './fake-page.ts'

await setStage(
  [
    [/ConfirmDialog\.tsx$/, "export const ConfirmDialog = ({ id, error, onYes, children }) => { shows(error ? `${id}: ${error}` : ''); globalThis.yes[id] = onYes; return children }"],
    [/NoticeDialog\.tsx$/, "export const TextNotice = ({ id, text }) => { shows(text ? `${id}: ${text}` : ''); return null }; export const NoticeDialog = ({ id, message }) => { shows(`${id}: ${message}`); return null }"],
    [/failure\.tsx$/, "export const failureOf = (err) => err.message; export const BoardError = ({ id, words }) => { shows(`${id}: ${words}`); return null }"],
    [/Button\.tsx$/, "export const Button = ({ id, onClick, children }) => { globalThis.presses[id ?? children] = onClick; return null }; export const buttonClassName = () => ''"],
    [/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => children'],
    [/Tooltip\.tsx$/, 'export const Tooltip = ({ children }) => children']
  ],
  '/',
  /\/(FriendManager|IpBannedDialog|prefs|AdminPage)\.tsx$/
)

const { flushSync } = await import('react-dom')
const { createElement, Fragment } = await import('react')
const { FriendManager } = await import('../src/shared-components/FriendManager.tsx')
const { AdminPage } = await import('../src/app/admin/AdminPage.tsx')
const { IpBannedDialog } = await import('../src/shared-components/IpBannedDialog.tsx')
const { useFilters, HideWordsButton } = await import('../src/app/board/prefs.tsx')
const { closeFriendManager, openFriendManager } = await import('../src/infra/atoms/ask-atoms.ts')
const { ipBannedAtom } = await import('../src/infra/atoms/ip-ban-atoms.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { logoutWarningAtom, shieldConfigAtom, shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
const { useLogout } = await import('../src/shared-components/useLogout.ts')
const { store } = await import('../src/infra/store.ts')

const yes: Record<string, () => void> = {}
const presses: Record<string, (e: object) => void> = {}
const EVENT = { nativeEvent: { detail: 0 } }
Object.assign(globalThis, { yes, presses })
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })

let who: string | null = 'ann'
stage.answer = (path) => {
  if (path === '/api/me') return says(200, { id: who && 'id-1', name: who })
  if (path === '/api/errors') return says(200, [])
  if (path === '/api/jannies') return says(200, [{ name: 'jan' }])
  if (path === '/api/me/board-filters') return says(200, { words: ['old'] })
  if (path === '/api/anon-requests') return says(200, { requests: who?.startsWith('ann') ? [{ id: 'r1', board: 'b', slug: 's', postId: 1, status: 'pending', incoming: true }] : [] })
  return says(200, path === '/api/following' ? [] : {})
}
let waits: (() => void)[] = []
let slow: RegExp | null = null
let logouts = 0
const inner = globalThis.fetch
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const ask = `${init?.method ?? 'GET'} ${path}`
  if (ask.startsWith('GET ') && !slow?.test(ask)) return inner(path, init)
  if (ask.startsWith('POST /api/logout')) {
    logouts += 1
    return new Response(null, { status: 204 })
  }
  await new Promise<void>((next) => waits.push(next))
  return slow ? inner(path, init) : says(400, { error: 'broke' })
}) as typeof fetch
const land = async () => {
  assert.equal(waits.length, 1)
  waits.splice(0).forEach((go) => go())
  await pass(300)
}
const become = async (next: string | null) => {
  who = next
  if (next === 'anna') void auth.nameChanged('anna')
  else flushSync(() => store.set(auth.meAtom, next))
  await pass(300)
}
const start = async (at = '/') => {
  who = 'ann'
  store.set(auth.meAtom, 'ann')
  await openPage(at, { '/admin': AdminPage, '/': () => createElement(Fragment, null, createElement(FriendManager), createElement(IpBannedDialog), createElement(Hides), createElement(Leaves), createElement(HideWordsButton)) })
  await pass(300)
}
const hooks = { hide: async (_word: string) => undefined as void, logOut: () => undefined as void }
const Leaves = () => {
  Object.assign(hooks, { logOut: useLogout().leave })
  return null
}
const Hides = () => {
  const { change } = useFilters()
  Object.assign(hooks, { hide: (word: string) => change(word, true) })
  return null
}
afterEach(() => {
  leave()
  waits = []
  slow = null
  logouts = 0
  store.set(shieldStateAtom, 'hidden')
  store.set(logoutWarningAtom, false)
  closeFriendManager()
  store.set(ipBannedAtom, null)
  queryClient.clear()
})

const CASES: [string, () => Promise<void>, string][] = [
  ['a friend request', async () => (openFriendManager('incoming'), await pass(300), presses['friend-in-r1-no']!(EVENT)), 'friend-manager: broke'],
  ['a site janny', async () => presses.remove!(EVENT), 'admin-janny-error: broke'],
  ['a word to the keepers', async () => (store.set(ipBannedAtom, 'club'), await settle(), yes['ip-banned']!()), 'ip-banned: not sent: broke']
]
for (const [what, press, words] of CASES)
  for (const next of ['ann', 'anna', 'bob', null])
    for (const late of [true, false])
      test(`${what} refused ${late ? 'late' : 'before'} is told only to the account that pressed: ${next ?? 'nobody'}`, async () => {
        await start(words.startsWith('admin') ? '/admin' : '/')
        await press()
        await settle()
        if (!late) await land()
        assert.deepEqual(stage.shown, late ? [] : [words])
        await become(next)
        if (late) await land()
        assert.deepEqual(stage.shown, next?.startsWith('ann') ? [words] : [])
      })

test('a note of the ban window that is already on the page leaves with the account', async () => {
  for (const next of ['anna', 'bob']) {
    await start()
    store.set(ipBannedAtom, 'club')
    await settle()
    yes['ip-banned']!()
    await settle()
    store.set(ipBannedAtom, null)
    await land()
    assert.deepEqual(stage.shown, ['ip-banned-late-error: ask not sent: broke'])
    await become(next)
    assert.deepEqual(stage.shown, next === 'anna' ? ['ip-banned-late-error: ask not sent: broke'] : [])
    leave()
  }
})

for (const next of ['ann', 'anna', 'bob', null])
  test(`a word that could not be hidden is told only to the account that hid it: ${next ?? 'nobody'}`, async () => {
    await start()
    let told = ''
    void hooks.hide('spam').catch((err: Error) => (told = err.message))
    await settle()
    await become(next)
    await land()
    assert.equal(told, next?.startsWith('ann') ? 'broke' : '')
  })

for (const next of ['ann', 'anna', 'bob'])
  for (const last of [true, false])
    test(`a log out waiting for ${last ? 'the warning about the last device' : 'its answer'} never reaches the next account: ${next}`, async () => {
      await start()
      const usual = stage.answer
      stage.answer = (path, search) => (path === '/api/shield/me' ? says(200, { key: null, history: [], logins: last ? 1 : 2 }) : usual(path, search))
      store.set(shieldConfigAtom, null)
      store.set(shieldStateAtom, 'ready')
      slow = /shield\/me/
      hooks.logOut()
      await settle()
      await become(next)
      await land()
      stage.answer = usual
      const own = next !== 'bob'
      assert.deepEqual([logouts, store.get(logoutWarningAtom)], [own && !last ? 1 : 0, own && last])
    })
