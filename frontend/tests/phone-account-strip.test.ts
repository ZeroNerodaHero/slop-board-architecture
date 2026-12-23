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
export const PhoneFriends = () => useAtomValue(myServersAtom) === 0 || createElement('div', { id: 'friends' },
  createElement('button', { id: 'fold', 'aria-expanded': true }),
  Array.from({ length: globalThis.friendCount }, (_, i) => createElement('button', { id: 'friend-' + i, key: i })),
  createElement('button', { id: 'last-fold', 'aria-expanded': true }))`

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
const SCREEN = 700
const HEADING = 34
let size = 1
let box: FakeElement

const find = (id: string) => {
  const hit = box.all().find((node) => node.attributes.id === id)
  assert.ok(hit, id)
  return hit
}
const finding = () => box.all().some((node) => 'data-finding' in node.attributes)
const tools = () => 56 * size + 1
const room = () => SCREEN - BAR - (finding() ? 0 : tools())
const above = () => (finding() ? 60 : 280) * size
const tall = (node: FakeElement) => ('aria-expanded' in node.attributes ? HEADING : 48) * size
const rows = () => box.all().find((node) => node.attributes.id === 'friends')?.children ?? []
const listed = () => rows().reduce((sum, node) => sum + tall(node), 0)
const minHeight = () => {
  const style = box.all().find((node) => node.children.some((child) => child.attributes?.id === 'friends'))?.style as { minHeight?: string } | undefined
  return parseFloat(style?.minHeight || '0')
}

class FakeElement {
  [key: string]: unknown
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = { setProperty: nothing, removeProperty: nothing }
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
  closest = () => (rows().includes(this) ? this : null)
  getBoundingClientRect = () => {
    if (this.attributes.id === 'account-page') return { top: BAR, bottom: BAR + room() }
    const start = BAR + above() - find('account-page').scrollTop
    const at = rows().indexOf(this)
    if (at < 0) {
      assert.ok(this.children.includes(find('friends')))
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
  addEventListener: nothing,
  dispatchEvent: nothing,
  removeEventListener: nothing
}
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
startClock()

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { ASKS_KEY } = await import('../src/contracts/ask.ts')
const { dmOpenAtom } = await import('../src/infra/atoms/dm-atoms.ts')
const { friendsOpenAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts')
const { setSidebarFolded } = await import('../src/infra/atoms/settings-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { PhoneAccount } = await import('../src/shared-components/PhoneAccount.tsx')

let leave = nothing
afterEach(() => leave())

async function search(friends: number, scale = 1) {
  size = scale
  Object.assign(globalThis, { friendCount: friends })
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
