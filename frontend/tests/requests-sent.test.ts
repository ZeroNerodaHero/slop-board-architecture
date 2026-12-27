import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const presses = new Map<string, (e: object) => void>()
let at = 1_000
mock.method(performance, 'now', () => at)
const click = (id: string, detail = 1) => presses.get(id)!({ nativeEvent: { detail, clientX: 300, clientY: 200, timeStamp: at } })
Object.assign(globalThis, { presses })
const STUBS: [RegExp, string][] = [
  [/\/ConfirmDialog\.tsx$/, 'export const ConfirmDialog = ({ children }) => children ?? null'],
  [/\/Button\.tsx$/, `import { createElement } from 'react'; export const Button = ({ id, onClick, children, 'aria-label': label }) => { globalThis.presses.set(id, onClick); return createElement('button', { id, 'aria-label': label }, children) }`]
]
registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    const stub = STUBS.find(([file]) => file.test(url))
    if (stub) return { format: 'module', source: stub[1], shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
const node = { style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { toggle: nothing, add: nothing, remove: nothing }, setAttribute: nothing, removeAttribute: nothing, appendChild: nothing }
const OLD = JSON.stringify([{ list: 'groups', on: true }, { list: 'following', on: true }, { list: 'friends', on: true }])
const kept = new Map([
  ['settings.sidebarLists', OLD],
  ['settings.sidebarShares', JSON.stringify({ friends: 2, following: 5, groups: 1 })],
  ['settings.sidebarFolds', JSON.stringify({ friends: false, following: true, groups: true })]
])
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null, documentElement: node, body: node, head: node, createElement: () => ({ ...node }), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }),
  __BUILD__: 'b1',
  location: new URL('http://local/'),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  getComputedStyle: () => ({ fontSize: '16px' }),
  addEventListener: nothing,
  removeEventListener: nothing
})

const person = (name: string, mutual: boolean, day: string) => ({ name, verified: true, avatar: null, bio: '', presence: 'online', followed_at: `2026-12-${day}T00:00:00Z`, mutual })
let list: object[] = []
let asked: string[] = []
const says = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const path = String(input)
  if (init?.method === 'POST') {
    asked.push(path)
    return says(null, 204)
  }
  if (path === '/api/me') return says({ name: 'ann' })
  return says(path === '/api/following' ? list : path === '/api/anon-requests' ? { requests: [] } : {})
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { openFriendManager } = await import('../src/infra/atoms/ask-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { followingAtom, forgetFollowing, loadFollowing, sentRequestsAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts')
const settings = await import('../src/infra/atoms/settings-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { ChatList } = await import('../src/shared-components/ChatList.tsx')
const { FriendManager } = await import('../src/shared-components/FriendManager.tsx')
const { Friends } = await import('../src/shared-components/Friends.tsx')
const { PhoneFriends } = await import('../src/shared-components/PhoneFriends.tsx')
const { SidebarTab } = await import('../src/shared-components/user-modal/SidebarTab.tsx')

const drawn = (part: unknown, props: object = {}) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(part as never, props)))))
const SIDEBARS: [string, () => string][] = [
  ['open', () => drawn(Friends, { open: true, side: 'left', onPick: nothing })],
  ['closed', () => drawn(Friends, { open: false, side: 'left', onPick: nothing })],
  ['phone', () => drawn(PhoneFriends, { open: true, onPick: nothing })]
]
const PLACES: [string, () => string][] = [
  ['the friends window', () => (openFriendManager('outgoing'), drawn(FriendManager))],
  ['the phone chat sheet', () => drawn(ChatList)]
]
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}

beforeEach(async () => {
  at += 2_000
  asked = []
  presses.clear()
  list = [person('bob', true, '01'), person('cat', false, '02'), person('dan', false, '03')]
  store.set(meAtom, 'ann')
  forgetFollowing()
  store.set(myServersAtom as never, [] as never)
  await loadFollowing()
  assert.equal(store.get(followingAtom)?.length, 3)
})

for (const [what, draw] of SIDEBARS) {
  test(`the sidebar has friends and nobody who has not accepted: ${what}`, () => {
    const html = draw()
    assert.match(html, /id="friend-bob"/)
    assert.doesNotMatch(html, /friend-cat|friend-dan|following|friends-list/)
  })

  test(`with only requests sent the sidebar has no friends yet: ${what}`, async () => {
    list = [person('cat', false, '02')]
    await loadFollowing()
    const html = draw()
    assert.doesNotMatch(html, /friend-cat|following|lists are hidden/)
    if (what !== 'closed') assert.match(html, /no friends yet/)
  })

  test(`a visitor keeps what the browser stored and sees no section for it: ${what}`, () => {
    const follows = JSON.stringify([{ name: 'cat', at: '2026-12-02T00:00:00.000Z' }])
    kept.set('follows', follows)
    store.set(meAtom, null)
    const html = draw()
    assert.doesNotMatch(html, /friend-cat|following|friends-loading/)
    assert.equal(kept.get('follows'), follows)
    kept.delete('follows')
  })
}

test('a saved order that names following keeps the order, shares and folds of the rest', () => {
  assert.deepEqual(store.get(settings.sidebarListsAtom), [{ list: 'groups', on: true }, { list: 'friends', on: true }])
  assert.deepEqual(store.get(settings.sidebarSharesAtom), { friends: 2, groups: 1 })
  assert.deepEqual(store.get(settings.sidebarFoldsAtom), { friends: false, groups: true })
  const rows = [...drawn(SidebarTab).matchAll(/id="sidebar-list-(\w+)"/g)].map((found) => found[1])
  assert.deepEqual(rows, ['groups', 'friends'])
})

test('a saved choice with only following shown shows a list again', async () => {
  const was = kept.get('settings.sidebarLists')!
  kept.set('settings.sidebarLists', JSON.stringify([{ list: 'following', on: true }, { list: 'friends', on: false }, { list: 'groups', on: false }]))
  const again = (await import(`../src/infra/atoms/settings-atoms.ts${'?again'}`)) as typeof settings
  assert.deepEqual(store.get(again.sidebarListsAtom), [{ list: 'friends', on: true }, { list: 'groups', on: false }])
  kept.set('settings.sidebarLists', was)
})

for (const [where, draw] of PLACES) {
  test(`${where} has every request sent, newest first, under its words`, () => {
    const html = draw()
    assert.match(html, /requests sent/)
    assert.deepEqual([...html.matchAll(/id="friend-sent-(\w+)"/g)].map((found) => found[1]), ['dan', 'cat'])
    assert.match(html, /aria-label="cancel friend request to cat"/)
  })

  test(`a request sent can be cancelled in ${where}`, async () => {
    draw()
    click('friend-sent-cat-cancel')
    await settle()
    assert.deepEqual(asked, ['/api/users/cat/unfollow'])
    assert.deepEqual(store.get(sentRequestsAtom).map((f) => f.name), ['dan'])
    assert.doesNotMatch(draw(), /friend-sent-cat/)
  })

  for (const [gap, detail, both] of [[40, 1, false], [150, 1, false], [450, 1, false], [500, 1, true], [150, 0, true]] as const) {
    test(`a second ${detail ? 'click' : 'key press'} ${gap} ms after a cancel in ${where} ${both ? 'cancels' : 'leaves'} the next request`, async () => {
      draw()
      click('friend-sent-dan-cancel', detail)
      await settle()
      at += gap
      draw()
      click('friend-sent-cat-cancel', detail)
      await settle()
      assert.deepEqual(asked, both ? ['/api/users/dan/unfollow', '/api/users/cat/unfollow'] : ['/api/users/dan/unfollow'])
    })
  }

  test(`somebody who accepts leaves the requests sent in ${where} and is a friend in the sidebar`, async () => {
    list = [person('cat', true, '02')]
    await loadFollowing()
    assert.doesNotMatch(draw(), /friend-sent-cat/)
    assert.match(SIDEBARS[0]![1](), /id="friend-cat"/)
  })
}

test('a visitor has no requests sent', () => {
  store.set(meAtom, null)
  assert.deepEqual(store.get(sentRequestsAtom), [])
})
