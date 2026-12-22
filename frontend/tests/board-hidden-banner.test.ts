import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    if (url.endsWith('/Tooltip.tsx')) return { format: 'module', source: 'export const Tooltip = ({ children }) => children', shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
type Listener = (e: { type: string; deltaY?: number }) => void

class Node {
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  parentNode: Node | null = null
  childNodes: Node[] = []
  attributes = new Map<string, string>()
  listeners = new Map<string, Set<Listener>>()
  style = { setProperty: nothing }
  scrollTop = 0
  complete = false
  overflowY = 'visible'
  box = { top: 0, bottom: 0, left: 0, right: 0, width: 0 }
  textContent = ''
  nodeName: string
  tagName: string
  ownerDocument: unknown
  constructor(name: string) {
    this.nodeName = name.toUpperCase()
    this.tagName = this.nodeName
    this.ownerDocument = page
  }
  get parentElement() {
    return this.parentNode
  }
  get firstChild() {
    return this.childNodes[0] ?? null
  }
  get src() {
    return this.attributes.get('src') ?? ''
  }
  set src(value: string) {
    this.attributes.set('src', value)
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value))
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  appendChild(child: Node) {
    return this.insertBefore(child, null)
  }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child)
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length
    this.childNodes.splice(at, 0, child)
    child.parentNode = this
    return child
  }
  removeChild(child: Node) {
    this.childNodes = this.childNodes.filter((one) => one !== child)
    child.parentNode = null
    return child
  }
  contains = () => false
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(fn))
  }
  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn)
  }
  fire(type: string, more = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn({ type, ...more })
  }
  getBoundingClientRect() {
    return this.attributes.get('class')?.includes('h-36') ? banner : this.box
  }
  all(): Node[] {
    return this.childNodes.flatMap((child) => [child, ...child.all()])
  }
}

const HIDDEN = { top: -140, bottom: 4, left: 0, right: 900, width: 900 }
const SEEN = { top: 80, bottom: 224, left: 0, right: 900, width: 900 }
const PANE = { top: 64, bottom: 900, left: 0, right: 900, width: 900 }
const TILE = { top: 200, bottom: 350, left: 0, right: 200, width: 200 }
const BELOW = { top: 2000, bottom: 2150, left: 0, right: 200, width: 200 }
let banner = HIDDEN
let busy: Node[] = []

const page = Object.assign(Object.create(Node.prototype), { nodeType: 9, listeners: new Map(), childNodes: [], visibilityState: 'visible' })
const body = new Node('body')
const root = Object.assign(new Node('html'), { classList: { add: nothing, remove: nothing, toggle: nothing }, dataset: {} })
Object.assign(page, {
  body,
  documentElement: root,
  activeElement: null,
  createElement: (name: string) => new Node(name),
  createElementNS: (_: string, name: string) => new Node(name),
  createTextNode: (text: string) => Object.assign(new Node('#text'), { nodeType: 3, textContent: text }),
  querySelector: () => null,
  querySelectorAll: () => busy,
  getElementById: () => null
})
Object.defineProperty(page, 'images', { get: () => body.all().filter((node) => node.nodeName === 'IMG') })
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: globalThis,
  document: page,
  location: new URL('http://localhost/board/tech'),
  innerHeight: 900,
  innerWidth: 1440,
  HTMLIFrameElement: class {},
  HTMLElement: Node,
  ResizeObserver: class {
    observe = nothing
    unobserve = nothing
    disconnect = nothing
  },
  getComputedStyle: (node: Node) => ({ overflowY: node.overflowY }),
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  fetch: async () => new Promise(() => undefined)
})

const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { BoardHead } = await import('../src/app/board/catalog.tsx')
const { boardKeys } = await import('../src/app/board/data.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

const wait = (ms: number) => new Promise((next) => setTimeout(next, ms))
const SOON = 1500
async function until(done: () => unknown, ms = SOON) {
  const end = performance.now() + ms
  while (!done() && performance.now() < end) await wait(5)
}
let made = 0
let leave = nothing as () => void

function picture(box: typeof TILE) {
  const img = new Node('img')
  img.box = box
  body.appendChild(img)
  return img
}

function loaded(img: Node, how = 'load') {
  img.complete = true
  page.fire(how)
}

async function open(at: typeof HIDDEN, slug = `board${++made}`) {
  banner = at
  const board = { slug, title: slug, hue: 20, threads: 3, archived: 0, posts: 3, slots: 100 }
  const cards = ['a', 'b', 'c'].map((name, i) => ({ board: slug, slug: name, subject: name, excerpt: '', thumb: `/api/chat-images/${slug}-${name}`, opNum: i, replies: 0, images: 1 }))
  queryClient.setQueryData(boardKeys.boards, { boards: [board] })
  queryClient.setQueryData(boardKeys.threads(slug), cards)
  const pane = new Node('div')
  pane.overflowY = 'auto'
  pane.box = PANE
  pane.scrollTop = 220
  body.appendChild(pane)
  const app = createRoot(pane as unknown as Element)
  const wheels = () => pane.listeners.get('wheel')?.size ?? 0
  const own = wheels()
  app.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, createElement(BoardHead, { board: board as never, spin: false }))))
  leave = () => {
    app.unmount()
    body.removeChild(pane)
  }
  const shown = () => pane.all().find((node) => node.nodeName === 'IMG')?.src ?? null
  await until(() => shown() || wheels() > own)
  return { pane, shown, slug }
}

after(() => queryClient.clear())

afterEach(async () => {
  leave()
  leave = nothing
  busy = []
  body.childNodes = []
  await wait(20)
})

test('a banner out of sight is not asked for while a picture on screen loads', async () => {
  const tile = picture(TILE)
  picture(BELOW)
  const { shown } = await open(HIDDEN)
  assert.equal(shown(), null)
  await wait(250)
  assert.equal(shown(), null)
  loaded(tile)
  await until(shown)
  assert.match(shown() ?? '', /^\/api\/chat-images\//)
})

test('a picture that fails does not hold the banner back', async () => {
  const tile = picture(TILE)
  const { shown } = await open(HIDDEN)
  assert.equal(shown(), null)
  loaded(tile, 'error')
  await until(shown)
  assert.ok(shown())
})

test('a page still showing its bones holds the banner back', async () => {
  const bones = new Node('div')
  bones.box = TILE
  busy = [bones]
  const { shown } = await open(HIDDEN)
  await wait(150)
  assert.equal(shown(), null)
  busy = []
  await until(shown)
  assert.ok(shown())
})

test('scrolling up asks for the banner at once, scrolling down does not', async () => {
  picture(TILE)
  const { pane, shown } = await open(HIDDEN)
  pane.scrollTop = 400
  pane.fire('scroll')
  pane.fire('wheel', { deltaY: 40 })
  await wait(20)
  assert.equal(shown(), null)
  pane.scrollTop = 390
  pane.fire('scroll')
  await until(shown)
  assert.ok(shown())
})

test('a wheel turned up asks for the banner before the page has moved', async () => {
  picture(TILE)
  const { pane, shown } = await open(HIDDEN)
  pane.fire('wheel', { deltaY: -40 })
  await until(shown)
  assert.ok(shown())
})

test('a picture that never answers holds the banner back for 4 seconds', async () => {
  picture(TILE)
  const { shown } = await open(HIDDEN)
  await wait(3500)
  assert.equal(shown(), null)
  await until(shown, 3000)
  assert.ok(shown())
})

test('a banner in sight is asked for at once, whatever is loading', async () => {
  picture(TILE)
  const { shown } = await open(SEEN)
  assert.ok(shown())
})

test('the same pick is kept from the wait to the next page', async () => {
  const tile = picture(TILE)
  const first = await open(HIDDEN)
  leave()
  const again = await open(HIDDEN, first.slug)
  assert.equal(again.shown(), null)
  loaded(tile)
  await until(again.shown)
  const pick = again.shown()
  assert.ok(pick)
  leave()
  picture(TILE)
  const last = await open(HIDDEN, first.slug)
  assert.equal(last.shown(), pick)
})
