import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('/shared-components/About')) return next(`${specifier}.tsx`, context)
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('/ProfileHeader.tsx'))
      return { format: 'module', source: 'const says = (whose) => ({ name, avatar, version }) => { globalThis.drawn.push([name, whose, avatar ?? version ?? "no card"].join(" ")); return null }; export const MyPicture = says("mine"); export const PhonePicture = says("theirs"); export const ProfileHeader = () => null', shortCircuit: true }
    if (/\/(About|PageFrame|PhoneBar|Face|PhoneProfileActions)\.tsx$/.test(url)) return { format: 'module', source: 'export const ActionsRoom = () => null; export const PhoneProfileActions = () => null; export const About = () => null; export const PageFrame = ({ phoneBar }) => phoneBar; export const HomeLink = () => null; export const PhoneBar = () => null; export const Face = () => null', shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')
const { pass, startClock } = await import('./clock.ts')

const nothing = () => undefined
type FakeNode = Record<string, unknown>
const page: FakeNode = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const made: FakeNode[] = []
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
const drawn: string[] = []
let phone = true
const kept = new Map<string, string>()
Object.assign(globalThis, {
  drawn,
  window: globalThis,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  location: new URL('http://localhost/'),
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  matchMedia: () => ({ get matches() { return phone }, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  cancelAnimationFrame: nothing,
  getComputedStyle: () => ({ overflowY: '' }),
  document: { ...page, documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})

let who: string | null = 'ann'
let down = false
let held: (() => void)[] | null = null
const calls: string[] = []
globalThis.fetch = (async (input: string | URL | Request) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  calls.push(path)
  const me = who
  const line = held
  if (line) await new Promise<void>((done) => line.push(done))
  if (down) return Response.json({ error: 'down' }, { status: 503 })
  if (path.startsWith('/api/users/none')) return Response.json({ error: 'no such user' }, { status: 404 })
  if (/^\/api\/users\/\w+$/.test(path)) return Response.json({ name: path.split('/').at(-1), followers: me === 'ann' ? 1 : me === 'bob' ? 3 : 2, presence: 'offline', verified: true, avatar: me === 'ann' ? 1 : me === 'bob' ? 3 : 2, following: me === 'ann' })
  if (path.startsWith('/api/users/')) return Response.json({ blocks: [], cols: 12, meta: {}, socials: { links: [] }, avatar: me === null || path.split('/')[3] !== me ? null : me === 'ann' ? 1 : 3, joined: '2026-01-01T00:00:00Z', followers: 1 })
  return Response.json({})
}) as typeof fetch

const { Provider, useAtomValue } = await import('jotai')
const { createElement, useEffect } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, Route, Routes } = await import('react-router-dom')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetFollowing, goneNamesAtom, peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { ProfilePage } = await import('../src/app/profile/ProfilePage.tsx')
const { useProfileCard } = await import('../src/shared-components/ProfilePopup.tsx')

startClock()

const until = async (done: () => boolean, what: () => string) => {
  for (let i = 0; i < 300 && !done(); i += 1) await pass(10)
  assert.ok(done(), what())
}
const shows = async (wanted: string) => {
  await until(() => drawn.at(-1) === wanted, () => `${drawn.at(-1)} instead of ${wanted}`)
  await pass(60)
  assert.equal(drawn.at(-1), wanted)
}
const cleanups: (() => void)[] = []
const Panel = () => {
  const me = useAtomValue(meAtom)
  useEffect(() => forgetFollowing(), [me])
  return null
}
const Card = () => {
  const peek = useProfileCard('none')
  drawn.push(peek.gone ? 'gone' : peek.card ? 'card' : 'loading')
  return null
}
function mount(name: string, part: () => unknown = ProfilePage, panelFirst = false) {
  const root = createRoot(nodeOf('div') as unknown as Element)
  const page = createElement(Routes, { key: 'page' }, createElement(Route, { path: '/profile/:name', element: createElement(part as typeof ProfilePage) }))
  const panel = createElement(Panel, { key: 'panel' })
  flushSync(() => root.render(createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: [`/profile/${name}`] }, panelFirst ? [panel, page] : [page, panel]))))
  cleanups.push(() => flushSync(() => root.unmount()))
}
function become(name: string | null) {
  who = name
  calls.length = 0
  flushSync(() => store.set(meAtom, name))
}
const cards = (name = 'cat') => calls.filter((path) => path === `/api/users/${name}`).length

beforeEach(() => {
  phone = true
  down = false
  held = null
  who = 'ann'
  store.set(meAtom, 'ann')
  store.set(peeksAtom, {})
  store.set(goneNamesAtom, {})
  drawn.length = 0
  calls.length = 0
})
afterEach(() => cleanups.splice(0).forEach((run) => run()))

for (const panelFirst of [false, true]) {
  const order = panelFirst ? 'the panel first' : 'the page first'
  for (const [what, name, next, then] of [
    ['logging out on a profile', 'cat', null, 'cat theirs 2'],
    ['logging out on your own profile', 'ann', null, 'ann theirs 2'],
    ['switching account on a profile', 'cat', 'bob', 'cat theirs 3'],
    ['switching to the account of the profile', 'bob', 'bob', 'bob mine 3']
  ] as const) {
    test(`${what} on a phone shows its card again, ${order}`, async () => {
      mount(name, ProfilePage, panelFirst)
      await shows(`${name} ${name === 'ann' ? 'mine' : 'theirs'} 1`)
      become(next)
      await shows(then)
      assert.equal(cards(name), 1, 'the card is asked for once')
    })
  }
}

test('opening a profile asks for its card once', async () => {
  mount('cat')
  await shows('cat theirs 1')
  assert.equal(cards(), 1)
})

test('an answer for the account before never shows after logging out', async () => {
  const line: (() => void)[] = []
  mount('cat')
  await shows('cat theirs 1')
  store.set(peeksAtom, {})
  held = line
  become('bob')
  await until(() => line.length > 0, () => 'never asked')
  held = null
  who = 'ann'
  drawn.length = 0
  become(null)
  line.forEach((done) => done())
  await shows('cat theirs 2')
  assert.deepEqual([...new Set(drawn)].filter((one) => one !== 'loading'), ['cat theirs 2'])
})

test('a card that cannot be loaded after logging out still shows the profile', async () => {
  mount('cat')
  await shows('cat theirs 1')
  down = true
  become(null)
  await shows('cat theirs no card')
})

test('a name nobody has stays nobody after logging out', async () => {
  mount('none', Card)
  await shows('gone')
  become(null)
  await until(() => cards('none') === 1, () => 'never asked again')
  await shows('gone')
})
