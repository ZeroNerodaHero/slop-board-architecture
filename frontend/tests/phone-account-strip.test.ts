import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

import { pass, startClock } from './clock.ts'

const ROWS = `import { createElement } from 'react';
import { useAtomValue } from 'jotai';
import { myServersAtom } from '@/infra/atoms/groups-atoms';
import { sidebarFoldsAtom } from '@/infra/atoms/settings-atoms';
const many = (what, length) => Array.from({ length }, (_, i) => createElement('button', { id: what + i, key: i }));
export const PhoneFriends = () => {
  const folded = useAtomValue(sidebarFoldsAtom).friends;
  return useAtomValue(myServersAtom) === 0 || createElement('div', { id: 'friends' },
    createElement('button', { id: 'fold', 'aria-expanded': !folded }),
    many('friend-', folded ? 0 : globalThis.friendCount),
    createElement('button', { id: 'last-fold', 'aria-expanded': true }),
    many('group-', globalThis.groupCount));
}`

registerHooks({
  load(url, context, next) {
    if (url.endsWith('/PhoneFriends.tsx')) return { format: 'module', source: ROWS, shortCircuit: true }
    if (url.endsWith('/Face.tsx')) return { format: 'module', source: 'export const Face = () => null', shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
const BAR = 56
const HEADING = 34
const SCREEN = 700
let size = 1
let turned = false
let keyboard = 0
let strip = 0
let viewed = nothing
let watchers: Watcher[] = []
let box: FakeElement

const find = (id: string) => {
  const hit = box.all().find((node) => node.attributes.id === id)
  assert.ok(hit, id)
  return hit
}
const finding = () => box.all().some((node) => 'data-finding' in node.attributes)
const tools = () => 56 * size + 1
const room = () => (turned ? 360 : SCREEN) - BAR - keyboard - strip - (finding() ? 0 : tools())
const above = () => (finding() ? 60 : 280) * size
const tall = (node: FakeElement) => ('aria-expanded' in node.attributes ? HEADING : 48) * size
const rows = () => box.all().find((node) => node.attributes.id === 'friends')?.children ?? []
const listed = () => rows().reduce((sum, node) => sum + tall(node), 0)
const minHeight = () => {
  const style = box.all().find((node) => node.children.some((child) => child.attributes?.id === 'friends'))?.style as { minHeight?: string } | undefined
  return parseFloat(style?.minHeight || '0')
}

class Watcher {
  tell: () => void
  constructor(tell: () => void) {
    this.tell = tell
  }
  observe = () => void (watchers.includes(this) || watchers.push(this))
  disconnect = () => void (watchers = watchers.filter((other) => other !== this))
}

class FakeElement {
  [key: string]: unknown
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = { setProperty: nothing, removeProperty: nothing, getPropertyValue: () => `${SCREEN - keyboard}px` }
  textContent = ''
  children: FakeElement[] = []
  parentElement: FakeElement | null = null
  attributes: Record<string, string> = {}
  isConnected = true
  scrolled = 0
  nodeName: string
  tagName: string
  ownerDocument: unknown
  constructor(name: string) {
    this.nodeName = this.tagName = name.toUpperCase()
    this.ownerDocument = page
  }
  get scrollTop() {
    return Math.max(0, Math.min(this.scrolled, above() + Math.max(listed(), minHeight()) - room()))
  }
  set scrollTop(to: number) {
    this.scrolled = to
    this.scrolled = this.scrollTop
  }
  get lastElementChild() {
    return this.children.at(-1)
  }
  get clientWidth() {
    return turned ? SCREEN : 360
  }
  get props() {
    return this[Object.keys(this).find((key) => key.startsWith('__reactProps$')) ?? ''] as Record<string, (e: unknown) => void>
  }
  setAttribute = (name: string, value: unknown) => void (this.attributes[name] = String(value))
  hasAttribute = (name: string) => name in this.attributes
  removeAttribute = (name: string) => void delete this.attributes[name]
  addEventListener = nothing
  removeEventListener = nothing
  focus = nothing
  blur = nothing
  closest = (what: string) => (what === '[data-finding]' ? finding() : rows().includes(this)) ? this : null
  querySelectorAll = () => rows().filter((node) => !('aria-expanded' in node.attributes))
  getBoundingClientRect = () => {
    if (this.attributes.id === 'account-page') return { top: BAR, bottom: BAR + room() }
    const start = BAR + above() - find('account-page').scrollTop
    const at = rows().indexOf(this)
    if (at < 0) {
      assert.ok(this === find('friends') || this.children.includes(find('friends')))
      return { top: start, bottom: start + listed() }
    }
    const top = rows()
      .slice(0, at)
      .reduce((sum, node) => sum + tall(node), start)
    return { top, bottom: top + tall(this) }
  }
  removeChild = (child: FakeElement) => void this.children.splice(this.children.indexOf(child), 1)
  insertBefore = (child: FakeElement, before: FakeElement | null) => {
    if (this.children.includes(child)) this.removeChild(child)
    child.parentElement = this
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child)
  }
  appendChild = (child: FakeElement) => this.insertBefore(child, null)
  all(): FakeElement[] {
    return this.children.flatMap((child) => (child instanceof FakeElement ? [child, ...child.all()] : []))
  }
}

const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
page.createElement = (name: string) => new FakeElement(name)
page.createElementNS = (_: string, name: string) => new FakeElement(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })
page.defaultView = globalThis

const kept = { getItem: () => null, setItem: nothing, removeItem: nothing }
const globals: Record<string, unknown> = {
  window: globalThis,
  document: Object.assign(page, { documentElement: new FakeElement('html'), body: new FakeElement('body'), getElementById: () => null, querySelector: () => null, visibilityState: 'visible' }),
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  sessionStorage: kept,
  localStorage: kept,
  location: new URL('http://site.test/'),
  Element: FakeElement,
  HTMLElement: FakeElement,
  HTMLIFrameElement: class {},
  ResizeObserver: Watcher,
  innerHeight: SCREEN,
  visualViewport: {
    scale: 1,
    get height() {
      return SCREEN - keyboard
    },
    addEventListener: (_: string, tell: () => void) => void (viewed = tell),
    removeEventListener: () => void (viewed = nothing)
  },
  addEventListener: nothing,
  dispatchEvent: nothing,
  removeEventListener: nothing
}
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
startClock()
const view = window.visualViewport
performance.now = () => Date.now()

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { ASKS_KEY } = await import('../src/contracts/ask.ts')
const { dmOpenAtom } = await import('../src/infra/atoms/dm-atoms.ts')
const { friendsOpenAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts')
const { setSidebarFolded, sidebarFoldsAtom } = await import('../src/infra/atoms/settings-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { PhoneAccount } = await import('../src/shared-components/PhoneAccount.tsx')

let leave = nothing
afterEach(() => leave())

async function search(friends: number, scale = 1, groups = 0) {
  size = scale
  turned = false
  keyboard = 0
  strip = 0
  Object.assign(globalThis, { friendCount: friends, groupCount: groups })
  setSidebarFolded('friends', false)
  setSidebarFolded('groups', false)
  store.set(friendsOpenAtom, true)
  queryClient.setQueryData([...ASKS_KEY, ''], { requests: [] })
  box = new FakeElement('div')
  const root = createRoot(box as unknown as Element)
  const account = createElement(PhoneAccount, { shown: true, me: 'ann', page: null, avatar: null, onClose: nothing })
  root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, account))))
  await pass(50)
  leave = () => {
    root.unmount()
    leave = nothing
  }
  find('friends-search').props.onFocus!({})
  await pass(20)
  assert.ok(finding())
}

async function tap(id: string) {
  find('friends-search').props.onBlur!({})
  find('account-page').props.onClickCapture!({ target: find(id) })
  const list = ({ fold: 'friends', 'last-fold': 'groups' } as const)[id]
  if (list) setSidebarFolded(list, !store.get(sidebarFoldsAtom)[list])
  await pass(200)
  assert.ok(!finding())
}

const spot = (id: string) => find(id).getBoundingClientRect()
const bottom = () => spot('account-page').bottom

for (const scale of [1, 1.25]) {
  test(`a friend tapped in the strip the tools come back to ends right above them, at text size ${scale * 100}`, async () => {
    await search(30, scale)
    find('account-page').scrollTop = 200
    const under = Array.from({ length: 30 }, (_, i) => `friend-${i}`).filter((id) => spot(id).bottom <= SCREEN && spot(id).bottom > SCREEN - tools())
    assert.ok(under.length > 0)
    const id = under.at(-1)!
    await tap(id)
    assert.ok(spot(id).bottom <= bottom())
    assert.ok(spot(id).bottom > bottom() - 1)
  })
}

test('a heading tapped in that strip ends right above the tools too', async () => {
  await search(30)
  find('account-page').scrollTop = 5000
  assert.equal(spot('last-fold').bottom, SCREEN)
  await tap('last-fold')
  assert.equal(spot('last-fold').bottom, bottom())
})

test('a tapped friend that still fits does not move', async () => {
  await search(30)
  find('account-page').scrollTop = 200
  const was = spot('friend-8').top
  await tap('friend-8')
  assert.equal(spot('friend-8').top, was)
})

test('a friend cut off by the screen before the tap is left where it was', async () => {
  await search(30)
  find('account-page').scrollTop = 200
  const cut = Array.from({ length: 30 }, (_, i) => `friend-${i}`).find((id) => spot(id).bottom > SCREEN + 1)!
  const was = spot(cut).top
  await tap(cut)
  assert.equal(spot(cut).top, was)
})

test('a short list shows whole with the page at its top', async () => {
  await search(3)
  await tap('friend-2')
  assert.equal(find('account-page').scrollTop, 0)
  assert.ok(spot('last-fold').bottom <= bottom())
})

test('a heading tapped on a short list stays under the finger, and the height held for it goes with a scroll to the top', async () => {
  await search(3)
  const was = spot('fold').top
  await tap('fold')
  assert.equal(spot('fold').top, was)
  assert.ok(minHeight() > 0)
  find('account-page').scrollTop = 0
  find('account-page').props.onScroll!({})
  assert.equal(minHeight(), 0)
})

async function change(what: () => void) {
  what()
  for (const watcher of watchers) watcher.tell()
  await pass(20)
}

async function held() {
  await search(30, 1, 8)
  const was = spot('fold').top
  await tap('fold')
  assert.equal(spot('fold').top, was)
  assert.ok(minHeight() > listed())
}

function letGo() {
  assert.equal(minHeight(), 0)
  assert.equal(watchers.length, 0)
  const account = find('account-page')
  account.scrollTop = 1e6
  assert.equal(account.scrollTop, Math.max(0, above() + listed() - room()))
}

test('the held height shrinks with every scroll up and never grows back', async () => {
  await held()
  const account = find('account-page')
  const start = account.scrollTop
  let was = minHeight()
  for (const up of [20, 40, 60]) {
    account.scrollTop = start - up
    account.props.onScroll!({})
    assert.equal(minHeight(), was - 20)
    was = minHeight()
  }
  account.scrollTop = 1e6
  account.props.onScroll!({})
  assert.equal(minHeight(), was)
  assert.equal(account.scrollTop, start - 60)
})

test('a phone turned sideways lets the held height go at once, and turned back it stays gone', async () => {
  await held()
  await change(() => (turned = true))
  letGo()
  await change(() => (turned = false))
  letGo()
})

test('a list that comes back shorter with the heading in view shows the whole page from its top', async () => {
  await held()
  await change(() => {
    Object.assign(globalThis, { groupCount: 2 })
    store.set(myServersAtom, [])
  })
  letGo()
  assert.equal(find('account-page').scrollTop, 0)
  assert.ok(spot('fold').top >= BAR)
})

for (const scale of [1.1, 1.25]) {
  test(`a text size of ${scale * 100} set in another tab lets the held height go`, async () => {
    await held()
    await change(() => (size = scale))
    letGo()
  })
}

test('a keyboard that closes because of the tap keeps the heading under the finger however late, one that opens later does not', async () => {
  await search(30, 1, 8)
  keyboard = 250
  const was = spot('fold').top
  await tap('fold')
  await pass(3000)
  await change(() => (keyboard = 100))
  assert.equal(spot('fold').top, was)
  await change(() => (keyboard = 0))
  assert.equal(spot('fold').top, was)
  assert.ok(minHeight() > listed())
  await pass(1000)
  await change(() => (keyboard = 250))
  letGo()
})

test('a heading low on the page stays under the finger when the page grows only after the search ended', async () => {
  await search(30, 1, 8)
  keyboard = 250
  find('account-page').scrollTop = 1180
  const was = spot('last-fold').top
  assert.ok(spot('last-fold').bottom <= bottom() && spot('last-fold').bottom > bottom() - tools())
  await tap('last-fold')
  await change(() => (keyboard = 0))
  assert.equal(spot('last-fold').top, was)
})

test('a keyboard over the page lets the held height go even when the page keeps its size', async () => {
  await held()
  await pass(1000)
  Object.assign(globalThis, { visualViewport: { height: 400, scale: 1 } })
  viewed()
  letGo()
  Object.assign(globalThis, { visualViewport: view })
})

test('a scroll that comes before the page is measured again lets the held height go too', async () => {
  await held()
  turned = true
  find('account-page').props.onScroll!({})
  letGo()
})

test('a strip that leaves right after a tap outside a search lets the held height go', async () => {
  await held()
  strip = 56
  await pass(1000)
  const account = find('account-page')
  for (let i = 0; i < 2; i += 1) {
    account.props.onClickCapture!({ target: find('fold') })
    setSidebarFolded('friends', !store.get(sidebarFoldsAtom).friends)
    await pass(20)
  }
  assert.ok(minHeight() > listed())
  await change(() => (strip = 0))
  letGo()
})

test('a friend moved between two lists of the same length lets the held height go', async () => {
  await search(3, 1, 2)
  await tap('last-fold')
  assert.ok(minHeight() > listed())
  await change(() => {
    Object.assign(globalThis, { friendCount: 2, groupCount: 3 })
    store.set(myServersAtom, [])
  })
  letGo()
})

test('a list that comes back shorter lets the held height go once the heading has left the screen', async () => {
  await search(30)
  find('account-page').scrollTop = 5000
  await tap('last-fold')
  Object.assign(globalThis, { friendCount: 3 })
  store.set(myServersAtom, [])
  await pass(20)
  assert.equal(minHeight(), 0)
  assert.equal(find('account-page').scrollTop, 0)
})

test('a chat opened after a heading was tapped lets the held height go', async () => {
  await search(3)
  await tap('fold')
  store.set(dmOpenAtom, true)
  await pass(20)
  assert.equal(minHeight(), 0)
  assert.equal(find('account-page').scrollTop, 0)
  store.set(dmOpenAtom, false)
})

test('a later fold does not scroll back to a friend tapped before it', async () => {
  await search(30)
  await tap('friend-8')
  find('account-page').scrollTop = 5000
  const was = find('account-page').scrollTop
  assert.ok(spot('friend-8').bottom < BAR)
  setSidebarFolded('groups', true)
  await pass(20)
  assert.equal(find('account-page').scrollTop, was)
})
