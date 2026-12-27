import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

import { pass, startClock } from './clock.ts'

const link = (part: string, id: string, to: string) =>
  `import { createElement } from 'react'; import { Link } from 'react-router-dom'; export const ${part} = () => createElement(Link, { id: '${id}', to: '${to}' })`
const PROBES: Record<string, string> = {
  '/PhoneTop.tsx': 'export const PhoneTop = ({ children }) => children',
  '/phone-boards.tsx': link('PhoneBoards', 'board', '/board/random'),
  '/phone-bulletin.tsx': link('PhoneBulletin', 'story', '/board/random/first'),
  '/phone-groups.tsx': `${link('PhoneGroups', 'group', '/groups/cats')}; export const usePhoneGroups = () => ({})`,
  '/phone-profile-tab.tsx': `import { createElement } from 'react'; import { Link } from 'react-router-dom'; export const PhoneProfileTab = ({ near, onDraft }) => createElement(Link, { id: 'mine', to: '/board/random', 'data-near': String(near), onDraft })`,
  '/PhoneSearch.tsx': `import { createElement } from 'react'; export const PhoneSearchButton = ({ id }) => createElement('button', { id })`,
  '/PhoneBar.tsx': "export const BAR_BUTTON = ''",
  '/EditAboutIcon.tsx': `import { createElement } from 'react'; export const EditAboutIcon = ({ id, pending, onClick }) => createElement('button', { id, 'data-pending': String(pending), onClick })`,
  '/phone-search.tsx': "const none = () => null; export const PhoneHomeFound = none; export const PhoneHomeSearch = none; export const usePhoneSearch = ({ opener }) => ((globalThis.opener = opener), { on: false, open: none })"
}

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const probe = Object.entries(PROBES).find(([name]) => url.endsWith(name))?.[1]
    if (probe) return { format: 'module', source: probe, shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
const WIDE = 390
type Heard = { type: string; run: (e: unknown) => void; capture: boolean }

class FakeElement {
  [key: string]: unknown
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = { setProperty: nothing, removeProperty: nothing }
  textContent = ''
  children: FakeElement[] = []
  parentElement: FakeElement | null = null
  attributes: Record<string, string> = {}
  heard: Heard[] = []
  scrollLeft = 0
  scrollTop = 0
  clientWidth = WIDE
  nodeName: string
  tagName: string
  ownerDocument: unknown
  constructor(name: string) {
    this.nodeName = this.tagName = name.toUpperCase()
    this.ownerDocument = page
  }
  get firstElementChild() {
    return this.children[0] ?? null
  }
  get props() {
    return this[Object.keys(this).find((key) => key.startsWith('__reactProps$')) ?? ''] as Record<string, unknown> | undefined
  }
  setAttribute = (name: string, value: unknown) => void (this.attributes[name] = String(value))
  removeAttribute = (name: string) => void delete this.attributes[name]
  addEventListener = (type: string, run: Heard['run'], how?: boolean | { capture?: boolean }) =>
    void this.heard.push({ type, run, capture: how === true || (typeof how === 'object' && how.capture === true) })
  removeEventListener = (type: string, run: Heard['run']) => void (this.heard = this.heard.filter((one) => one.type !== type || one.run !== run))
  hear = (type: string, e: unknown, capture: boolean) => this.heard.filter((one) => one.type === type && one.capture === capture).forEach((one) => one.run(e))
  scrollTo = ({ left = 0 }: { left?: number }) => {
    if (left === this.scrollLeft) return
    this.scrollLeft = left
    this.hear('scroll', { target: this }, false)
  }
  closest = (what: string): FakeElement | null => (this.tagName === what.toUpperCase() ? this : (this.parentElement?.closest(what) ?? null))
  focus = nothing
  getBoundingClientRect = () => ({ left: 0, top: 0, width: 60, height: 20 })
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
  querySelectorAll = (what: string) => this.all().filter((node) => what.slice(1, -1) in node.attributes)
}

const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
page.createElement = (name: string) => new FakeElement(name)
page.createElementNS = (_: string, name: string) => new FakeElement(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })
page.defaultView = globalThis
const body = new FakeElement('body')
const watcher = class {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}

const ORIGIN = 'http://site.test'
const entries: { url: URL; state: unknown }[] = []
let index = 0
let popped: (() => void) | null = null
const put = (at: number, state: unknown, url: string) => {
  entries.splice(at, entries.length, { url: new URL(url, ORIGIN), state })
  index = at
}
const history = {
  get state() {
    return entries[index]!.state
  },
  pushState: (state: unknown, _: string, url: string) => put(index + 1, state, url),
  replaceState: (state: unknown, _: string, url?: string) => {
    entries[index] = { url: new URL(url ?? entries[index]!.url.href, ORIGIN), state }
  },
  go: (by: number) => {
    index += by
    popped?.()
  }
}
const address = () => entries[index]!.url.pathname + entries[index]!.url.search

const globals: Record<string, unknown> = {
  window: globalThis,
  document: Object.assign(page, { documentElement: new FakeElement('html'), body, getElementById: () => null, querySelector: () => null, visibilityState: 'visible' }),
  history,
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  sessionStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  Element: FakeElement,
  HTMLElement: FakeElement,
  HTMLIFrameElement: class {},
  ResizeObserver: watcher,
  addEventListener: (type: string, run: () => void) => {
    if (type === 'popstate') popped = run
  },
  removeEventListener: nothing
}
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
Object.defineProperty(globalThis, 'location', { get: () => entries[index]?.url, configurable: true })
put(0, null, '/')
startClock()

const { Provider } = await import('jotai')
const { createElement, lazy, Suspense } = await import('react')
const { createRoot } = await import('react-dom/client')
const { createBrowserRouter, Outlet, RouterProvider } = await import('react-router-dom')
const { PhoneHome } = await import('../src/app/home/PhoneHome.tsx')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const SETTLED_MS = 1000
let leave = nothing

afterEach(() => {
  leave()
  store.set(meAtom, undefined)
})

async function openHome() {
  put(0, null, '/')
  const arrive: (() => void)[] = []
  const next = (id: string) =>
    lazy(() => new Promise<{ default: () => ReturnType<typeof createElement> }>((done) => arrive.push(() => done({ default: () => createElement('div', { id }) }))))
  const router = createBrowserRouter([
    {
      element: createElement(Suspense, { fallback: null }, createElement(Outlet)),
      children: [
        { path: '/', element: createElement(PhoneHome) },
        { path: '/board/random', element: createElement(next('board-page')) },
        { path: '/groups/cats', element: createElement(next('group-page')) },
        { path: '/profile/:name', element: createElement('div', { id: 'profile-page' }) }
      ]
    }
  ])
  const box = new FakeElement('div')
  const root = createRoot(box as unknown as Element)
  root.render(createElement(Provider, { store }, createElement(RouterProvider, { router })))
  await pass(50)
  leave = () => {
    root.unmount()
    router.dispose()
    leave = nothing
  }
  const find = (id: string) => box.all().find((node) => node.attributes.id === id)
  const click = async (id: string) => {
    const target = find(id)
    assert.ok(target, id)
    const path: FakeElement[] = []
    for (let at: FakeElement | null = target; at; at = at.parentElement) path.push(at)
    const e = {
      target,
      currentTarget: target,
      button: 0,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      }
    }
    for (const node of path.toReversed()) node.hear('click', e, true)
    for (const node of path) node.hear('click', e, false)
    for (const node of path) (node.props?.onClick as ((e: unknown) => void) | undefined)?.(e)
    await pass(10)
  }
  return {
    find,
    click,
    shown: () => find('home-pages')!.scrollLeft / WIDE,
    arrive: async () => {
      arrive.forEach((run) => run())
      await pass(20)
    },
    back: async () => {
      history.go(-1)
      await pass(50)
    }
  }
}

for (const [tab, card, there, opened, from] of [
  [1, 'board', '/board/random', 'board-page', '/?view=boards'],
  [2, 'group', '/groups/cats', 'group-page', '/?view=groups'],
  [3, 'mine', '/board/random', 'board-page', '/?view=profile']
] as const) {
  test(`a tap right after changing page opens the ${card} while its code still loads, and back returns to ${from}`, async () => {
    const home = await openHome()
    await home.click(`home-tab-${tab}`)
    await pass(30)
    await home.click(card)
    assert.equal(address(), there)
    await pass(SETTLED_MS)
    assert.equal(address(), there)
    await home.arrive()
    assert.ok(home.find(opened))
    assert.equal(home.find('home-pages'), undefined)
    await home.back()
    assert.equal(address(), from)
    assert.equal(home.shown(), tab)
    await pass(SETTLED_MS)
    assert.equal(address(), from)
  })
}

test('a page that still moves after the tap never takes the new address back', async () => {
  const home = await openHome()
  await home.click('home-tab-1')
  await pass(30)
  await home.click('board')
  home.find('home-pages')!.scrollTo({ left: 2 * WIDE })
  await pass(SETTLED_MS)
  assert.equal(address(), '/board/random')
  await home.arrive()
  await home.back()
  assert.equal(address(), '/?view=boards')
  assert.equal(home.shown(), 1)
})

test('without a tap the address follows the page once it settles, in the same place in history', async () => {
  const home = await openHome()
  await home.click('home-tab-2')
  await pass(30)
  assert.equal(address(), '/')
  await pass(SETTLED_MS)
  assert.equal(address(), '/?view=groups')
  await home.click('home-tab-0')
  await pass(SETTLED_MS)
  assert.equal(address(), '/')
  assert.equal(entries.length, 1)
})

for (const between of [0.8, 1, 1.8, 2, 2.2]) {
  test(`a slide that hangs at ${between} pages still ends on the tapped one`, async () => {
    const home = await openHome()
    const pages = home.find('home-pages')!
    pages.scrollTo({ left: between * WIDE })
    mock.timers.tick(200)
    pages.scrollTo({ left: 3 * WIDE })
    await pass(SETTLED_MS)
    assert.equal(home.shown(), 3)
    assert.equal(address(), '/?view=profile')
    assert.equal(entries.length, 1)
  })
}

test('the address waits for a page that is held between two', async () => {
  const home = await openHome()
  const pages = home.find('home-pages')!
  pages.scrollTo({ left: 1.6 * WIDE })
  await pass(SETTLED_MS)
  assert.equal(address(), '/')
  pages.scrollTo({ left: 2 * WIDE })
  await pass(SETTLED_MS)
  assert.equal(address(), '/?view=groups')
})

test('the profile is asked for from the groups page on, and stays', async () => {
  const home = await openHome()
  const near = () => home.find('mine')!.attributes['data-near']
  assert.equal(near(), 'false')
  await home.click('home-tab-1')
  await pass(SETTLED_MS)
  assert.equal(near(), 'false')
  await home.click('home-tab-2')
  await pass(SETTLED_MS)
  assert.equal(near(), 'true')
  await home.click('home-tab-0')
  await pass(SETTLED_MS)
  assert.equal(near(), 'true')
})

const corner = (home: Awaited<ReturnType<typeof openHome>>) => ['home-search-open', 'home-profile-edit'].filter((id) => !('inert' in home.find(id)!.parentElement!.attributes))

for (const [who, me, last] of [
  ['you', 'ann', ['home-profile-edit']],
  ['a visitor', null, ['home-search-open']],
  ['an account with no name yet', 'No Name', ['home-search-open']],
  ['nobody known yet', undefined, []]
] as const) {
  test(`the corner has one button to press on every page: ${who}`, async () => {
    store.set(meAtom, me)
    const home = await openHome()
    for (const [tab, wants] of [[0, ['home-search-open']], [1, ['home-search-open']], [2, ['home-search-open']], [3, last], [2, ['home-search-open']]] as const) {
      await home.click(`home-tab-${tab}`)
      await pass(SETTLED_MS)
      assert.deepEqual(corner(home), wants, `page ${tab}`)
      assert.equal((globalThis as { opener?: string }).opener, wants[0] ?? 'home-search-open')
    }
  })
}

test('the pencil opens the editor, and back returns to the profile page however fast it was pressed', async () => {
  store.set(meAtom, 'ann')
  const home = await openHome()
  await home.click('home-tab-3')
  await pass(30)
  assert.equal(address(), '/')
  await home.click('home-profile-edit')
  await pass(SETTLED_MS)
  assert.equal(address(), '/profile/ann')
  assert.deepEqual((entries[index]!.state as { usr: unknown }).usr, { edit: true })
  await home.back()
  assert.equal(address(), '/?view=profile')
  assert.equal(home.shown(), 3)
})

test('the mark of a waiting draft is only for the account that has it', async () => {
  store.set(meAtom, 'ann')
  const home = await openHome()
  const pending = () => home.find('home-profile-edit')!.attributes['data-pending']
  const onDraft = () => home.find('mine')!.props!.onDraft as (waits: boolean) => void
  assert.equal(pending(), 'false')
  onDraft()(true)
  await pass(20)
  assert.equal(pending(), 'true')
  store.set(meAtom, 'bob')
  await pass(20)
  assert.equal(pending(), 'false')
  onDraft()(true)
  await pass(20)
  assert.equal(pending(), 'true')
  onDraft()(false)
  await pass(20)
  assert.equal(pending(), 'false')
})
