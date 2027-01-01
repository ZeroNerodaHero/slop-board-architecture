import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ComponentType } from 'react'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('/GroupSquare.tsx'))
      return { format: 'module', source: 'export const GROUP_SQUARE_BOX = ""; export const GroupSquareFace = () => null; export const GroupSquare = ({ server }) => { globalThis.squares.push(server.name); return null }', shortCircuit: true }
    if (url.endsWith('/NewsPreviewCard.tsx')) return { format: 'module', source: 'export const useNewsPreviewAhead = () => undefined; export const NewsPreviewCard = () => null', shortCircuit: true }
    if (url.endsWith('/GeneratedAvatar.tsx')) return { format: 'module', source: 'export const GeneratedAvatar = () => null', shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
type FakeNode = Record<string, unknown>
const page: FakeNode = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const made: FakeNode[] = []
const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Record<string, unknown> | undefined
const nodeOf = (name: string): FakeNode => {
  const node = blank(name)
  made.push(node)
  return node
}
const blank = (name: string): FakeNode => ({
  nodeType: 1,
  nodeName: name.toUpperCase(),
  tagName: name.toUpperCase(),
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: page,
  style: { setProperty: nothing, removeProperty: nothing },
  dataset: {},
  textContent: '',
  ...Object.fromEntries(['focus', 'scrollTo', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing])),
  querySelector: () => null,
  querySelectorAll: () => [],
  contains: () => false,
  getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 })
})
page.createElement = nodeOf
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })
class Watcher {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}
const squares: string[] = []
const kept = new Map<string, string>()
Object.assign(globalThis, {
  squares,
  window: globalThis,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  location: new URL('http://localhost/'),
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  getComputedStyle: () => ({ fontSize: '16px' }),
  IntersectionObserver: Watcher,
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: { ...page, documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})

const group = (name: string, mine: boolean) => ({ name, badge: 'tag', color: '#3fb950', text_color: null, about: '', members: 1, online: 0, channels: [], public: !mine, mine, icon: null, banner: null, created_at: '2026-01-01T00:00:00Z' })
const emote = (name: string) => ({ id: `${name}-id`, name, group: name })
let who: string | null = 'ann'
let failing = false
let held: (() => void)[] | null = null
const calls: string[] = []
const answerFor = (path: string, me: string | null): [number, unknown] => {
  const mine = me ? [group(`${me}-group`, true)] : []
  if (path === '/api/explore') return [200, { yours: mine, discover: [group('open', false)] }]
  if (path === '/api/groups') return [200, [...mine, group('open', false)]]
  if (path === '/api/news') return [200, { posts: [] }]
  if (path === '/api/errors') return me === 'ann' ? [200, []] : [401, { error: 'admins only' }]
  if (path === '/api/jannies') return me === 'ann' ? [200, [{ name: 'jan' }]] : [401, { error: 'admins only' }]
  if (path.startsWith('/api/emotes/mine')) return [200, { group: me && `${me}-group`, emotes: me ? [emote(me)] : [] }]
  if (path.endsWith('/mine')) return [200, { postIds: me === 'ann' ? [7] : [] }]
  if (path.startsWith('/api/search')) return [200, [{ name: 'cat', following: me === 'ann', presence: 'offline', verified: false }]]
  if (path === '/api/users/cat') return [200, { name: 'cat', following: me === 'ann', presence: 'offline', verified: false }]
  if (path === '/api/shield/passkeys') return [200, { passkeys: [{ id: `${me}-key` }] }]
  if (path === '/api/shield/config') return [200, { enabled: { keys: true, passkeys: true, link: false, dms: false, optin: false }, allowed: true }]
  if (path === '/api/shield/me') return [200, { key: null, history: [], logins: me === 'ann' ? 1 : 2 }]
  if (path === '/api/groups/join/abc') return [200, { group: 'open', title: 'open', icon: null, members: 1, auto_approve: false, pending: true }]
  return [200, {}]
}
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/')
  const path = url.pathname
  calls.push(path)
  const [status, body] = failing ? [500, { error: 'down' }] : answerFor(path, who)
  const line = held
  if (line) await new Promise<void>((done) => line.push(done))
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const { focusManager, onlineManager, QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, Route, Routes } = await import('react-router-dom')
const { meAtom, myIdAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { groupsAtom, groupsLoadedAtom, leaveGroup, loadGroups } = await import('../src/infra/atoms/groups-atoms.ts')
const { loadPeek, peeksAtom, searchResultsAtom, setSearchQuery } = await import('../src/infra/atoms/follow-atoms.ts')
const { loadShieldPasskeys, shieldConfigAtom, shieldMeAtom, shieldPasskeysAtom } = await import('../src/infra/atoms/shield-state.ts')
const { loadMyEmotes, myEmoteGroupAtom, myEmotesAtom } = await import('../src/infra/emotes.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { ExplorePage } = await import('../src/app/explore/ExplorePage.tsx')
const { SiteNews } = await import('../src/app/home/boards-feed.tsx')
const { AdminPage } = await import('../src/app/admin/AdminPage.tsx')
const { JoinPage } = await import('../src/app/join/JoinPage.tsx')
const { useMine } = await import('../src/app/board/data.ts')
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity, retry: false } })

const cleanups: (() => void)[] = []
const pause = (ms = 25) => new Promise((done) => setTimeout(done, ms))
async function settle() {
  await pause()
  for (let i = 0; i < 40 && queryClient.isFetching() > 0; i++) await pause()
  await pause()
}
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await pause(10)
  assert.ok(ok(), 'waited too long')
}
function hold() {
  const line: (() => void)[] = []
  held = line
  const release = () => {
    if (held === line) held = null
    line.splice(0).forEach((done) => done())
  }
  cleanups.push(release)
  return release
}
function mount(part: ComponentType) {
  const root = createRoot(nodeOf('div') as unknown as Element)
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: ['/join/abc'] }, createElement(part))))))
  cleanups.push(() => flushSync(() => root.unmount()))
}
function become(name: string | null) {
  who = name
  squares.length = 0
  flushSync(() => store.set(meAtom, name))
}
async function comeBack() {
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await settle()
}
const shown = () => [...new Set(squares)].sort()
const count = (path: string) => calls.filter((call) => call === path).length

beforeEach(() => {
  failing = false
  held = null
  become('ann')
  queryClient.clear()
  calls.length = 0
})
afterEach(() => {
  cleanups.splice(0).reverse().forEach((clean) => clean())
  mock.timers.reset()
  kept.clear()
})
after(() => {
  queryClient.clear()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

for (const [what, next, sees] of [
  ['signing out', null, ['open']],
  ['switching accounts', 'bob', ['bob-group', 'open']]
] as const) {
  test(`the groups page follows the account after ${what}`, async () => {
    mount(ExplorePage)
    await settle()
    assert.deepEqual(shown(), ['ann-group', 'open'])
    const release = hold()
    become(next)
    await pause()
    assert.deepEqual(shown(), [])
    release()
    await settle()
    assert.deepEqual(shown(), sees)
  })

  test(`the groups page follows the account after ${what} when the answer fails`, async () => {
    mount(ExplorePage)
    await settle()
    failing = true
    become(next)
    await settle()
    assert.deepEqual(shown(), [])
  })
}

test('the groups page follows the account when it opens again later', async () => {
  mount(ExplorePage)
  await settle()
  cleanups.pop()!()
  become(null)
  become('bob')
  hold()
  mount(ExplorePage)
  await pause()
  assert.deepEqual(shown(), [])
})

test('the groups page keeps the public groups while signing in', async () => {
  become(null)
  mount(ExplorePage)
  await settle()
  const release = hold()
  become('bob')
  await pause()
  assert.deepEqual(shown(), ['open'])
  release()
  await settle()
  assert.deepEqual(shown(), ['bob-group', 'open'])
})

test('the groups page asks again when signing in before its first answer', async () => {
  become(null)
  const release = hold()
  mount(ExplorePage)
  await pause()
  held = null
  become('bob')
  await pause()
  release()
  await settle()
  assert.deepEqual(shown(), ['bob-group', 'open'])
})

test('the groups page drops an answer that was asked for by the account before', async () => {
  const release = hold()
  mount(ExplorePage)
  await pause()
  held = null
  become('bob')
  await settle()
  release()
  await settle()
  assert.deepEqual(shown(), ['bob-group', 'open'])
})

test('the groups page asks once on load, before the name is known', async () => {
  store.set(meAtom, undefined)
  calls.length = 0
  mount(ExplorePage)
  await settle()
  assert.deepEqual(shown(), ['ann-group', 'open'])
  become('ann')
  await settle()
  assert.equal(count('/api/explore'), 1)
})

test('the groups page waits until it is known who is here', async () => {
  store.set(viewerUnsureAtom, true)
  mount(ExplorePage)
  await settle()
  const waiting = count('/api/explore')
  store.set(viewerUnsureAtom, false)
  await settle()
  assert.deepEqual([waiting, count('/api/explore')], [0, 1])
})

for (const [what, fails] of [['is on its way', false], ['fails', true]] as const) {
  test(`the group list follows the account while the next answer ${what}`, async () => {
    await loadGroups()
    assert.equal(store.get(groupsAtom).length, 2)
    failing = fails
    if (!fails) hold()
    become('bob')
    const loading = loadGroups()
    await (fails ? loading : pause())
    assert.deepEqual(store.get(groupsAtom).map((one) => one.name), ['open'])
    assert.notEqual(store.get(groupsLoadedAtom), true)
  })
}

test('the group list follows the account when an older answer comes late', async () => {
  const release = hold()
  const late = loadGroups()
  await pause()
  held = null
  become('bob')
  await loadGroups()
  release()
  await late
  assert.deepEqual(store.get(groupsAtom).map((one) => one.name), ['bob-group', 'open'])
})

test('the admin lists follow the account', async () => {
  mount(AdminPage)
  await settle()
  assert.deepEqual(queryClient.getQueryData(['site-jannies']), [{ name: 'jan' }])
  assert.deepEqual(queryClient.getQueryData(['errors', 'all']), [])
  become('bob')
  await settle()
  assert.equal(queryClient.getQueryData(['site-jannies']), undefined)
  assert.equal(queryClient.getQueryData(['errors', 'all']), undefined)
})

test('the marks on your own posts follow the account', async () => {
  let ids: number[] = []
  store.set(meAtom, undefined)
  mount(() => {
    ids = [...useMine('tech', 'a').mine]
    return null
  })
  await settle()
  become('ann')
  await settle()
  assert.deepEqual(ids, [7])
  hold()
  become(null)
  await pause()
  assert.deepEqual(ids, [])
})

test('the emotes follow the account', async () => {
  await loadMyEmotes()
  assert.deepEqual(store.get(myEmotesAtom).map((one) => one.name), ['ann'])
  failing = true
  become('bob')
  await loadMyEmotes()
  assert.deepEqual(store.get(myEmotesAtom), [])
  assert.equal(store.get(myEmoteGroupAtom), null)
})

test('a profile card asked for before a switch is asked for again', async () => {
  store.set(peeksAtom, {})
  const release = hold()
  const card = loadPeek('cat')
  await pause()
  held = null
  become('bob')
  release()
  await card
  assert.equal(store.get(peeksAtom).cat?.card.following, false)
})

test('a search asked for before a switch is dropped', async () => {
  const release = hold()
  setSearchQuery('cat')
  await pause(260)
  held = null
  become('bob')
  release()
  await pause()
  assert.deepEqual(store.get(searchResultsAtom).hits, [])
  setSearchQuery('')
})

test('passkeys asked for before a switch are dropped', async () => {
  const config = { enabled: { keys: true, passkeys: true, link: false, dms: false, optin: false }, allowed: true }
  store.set(myIdAtom, 'ann-id')
  await pause()
  store.set(shieldConfigAtom, config as never)
  const release = hold()
  const late = loadShieldPasskeys()
  await pause()
  held = null
  become('bob')
  store.set(myIdAtom, null)
  store.set(myIdAtom, 'bob-id')
  await pause()
  store.set(shieldConfigAtom, config as never)
  const next = loadShieldPasskeys()
  await pause()
  release()
  await Promise.all([next, late])
  assert.deepEqual(store.get(shieldPasskeysAtom), [{ id: 'bob-key' }])
  store.set(myIdAtom, null)
})

test('the private message setup follows the account', async () => {
  Object.assign(globalThis, { indexedDB: {} })
  const release = hold()
  store.set(myIdAtom, 'ann-id')
  await until(() => {
    held?.splice(0, calls.includes('/api/shield/me') ? 0 : Infinity).forEach((done) => done())
    return calls.includes('/api/shield/me')
  })
  held = null
  become('bob')
  store.set(myIdAtom, null)
  store.set(myIdAtom, 'bob-id')
  await until(() => count('/api/shield/me') === 2)
  await pause()
  release()
  await pause()
  assert.equal(store.get(shieldMeAtom)?.logins, 2)
  store.set(myIdAtom, null)
})

test('a sent join request follows the account', async () => {
  mount(() => createElement(Routes, null, createElement(Route, { path: '/join/:code', element: createElement(JoinPage) })))
  await settle()
  const button = () => made.findLast((node) => propsOf(node)?.id === 'join-go')
  flushSync(() => (propsOf(button()!)!.onClick as () => void)())
  await settle()
  assert.equal(button(), undefined)
  become('bob')
  await settle()
  assert.ok(button())
})

let hours = 0
const freshClock = () => mock.timers.enable({ apis: ['Date'], now: Date.now() + ++hours * 3_600_000 })

for (const [what, part, path, fresh] of [
  ['the groups page', ExplorePage, '/api/explore', 10_000],
  ['site news', SiteNews, '/api/news', 60_000]
] as const) {
  test(`coming back to the tab asks for ${what} only once the answer is ${fresh / 1000} seconds old`, async () => {
    freshClock()
    mount(part)
    await settle()
    for (let i = 1; i < 5; i++) {
      mock.timers.tick(fresh / 5)
      await comeBack()
    }
    assert.equal(count(path), 1)
    mock.timers.tick(fresh / 5)
    await comeBack()
    assert.equal(count(path), 2)
  })

  test(`opening ${what} again, a reconnect and a failed answer still ask right away`, async () => {
    mount(part)
    await settle()
    cleanups.pop()!()
    mount(part)
    await settle()
    assert.equal(count(path), 2)
    onlineManager.setOnline(false)
    failing = true
    onlineManager.setOnline(true)
    await settle()
    assert.equal(count(path), 3)
    failing = false
    await comeBack()
    assert.equal(count(path), 4)
  })
}

for (const [where, regroup] of [
  ['this tab', () => leaveGroup('ann-group')],
  ['another tab', async () => void kept.set('groups-mark', String(Date.now()))]
] as const) {
  test(`coming back after leaving a group in ${where} asks for the groups page once`, async () => {
    freshClock()
    mount(ExplorePage)
    await settle()
    mock.timers.tick(1000)
    await regroup()
    await settle()
    calls.length = 0
    mock.timers.tick(1000)
    await comeBack()
    assert.equal(count('/api/explore'), 1)
    mock.timers.tick(1000)
    await comeBack()
    assert.equal(count('/api/explore'), 1)
  })
}

test('coming back while an old answer is on its way never shows it to the next account', async () => {
  mount(ExplorePage)
  await settle()
  const release = hold()
  void queryClient.refetchQueries({ queryKey: ['explore'] })
  await pause()
  held = null
  become('bob')
  release()
  await comeBack()
  assert.deepEqual(shown(), ['bob-group', 'open'])
})

test('coming back after the switch failed asks again and shows only the next account', async () => {
  mount(ExplorePage)
  await settle()
  failing = true
  become('bob')
  await settle()
  assert.deepEqual(shown(), [])
  failing = false
  await comeBack()
  assert.deepEqual(shown(), ['bob-group', 'open'])
})
