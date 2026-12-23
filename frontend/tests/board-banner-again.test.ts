import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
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

const page = new EventTarget() as EventTarget & Record<string, unknown>

const SEEN = { top: 80, bottom: 224, left: 0, right: 900, width: 900 }
const HIDDEN = { top: -140, bottom: -6, left: 0, right: 900, width: 900 }
let banner = SEEN

class Node extends EventTarget {
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  ownerDocument = page
  parentNode: Node | null = null
  childNodes: Node[] = []
  attributes = new Map<string, string>()
  style = { setProperty: () => undefined }
  textContent = ''
  nodeName: string
  tagName: string
  constructor(name: string) {
    super()
    this.nodeName = name.toUpperCase()
    this.tagName = this.nodeName
  }
  get firstChild() {
    return this.childNodes[0] ?? null
  }
  get src() {
    return this.attributes.get('src') ?? ''
  }
  set src(value: string) {
    if (this.nodeName === 'IMG' && value !== this.src) asked.push(value)
    this.attributes.set('src', value)
  }
  setAttribute(name: string, value: string) {
    if (name === 'src') this.src = String(value)
    else this.attributes.set(name, String(value))
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  appendChild(child: Node) {
    return this.insertBefore(child, null)
  }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child)
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child)
    child.parentNode = this
    return child
  }
  removeChild(child: Node) {
    this.childNodes = this.childNodes.filter((one) => one !== child)
    child.parentNode = null
    return child
  }
  getBoundingClientRect() {
    return this.nodeName === 'DIV' ? banner : SEEN
  }
  contains = () => false
  all(): Node[] {
    return this.childNodes.flatMap((child) => [child, ...child.all()])
  }
}

const asked: string[] = []
const line = { onLine: true, userAgent: 'test' }
Object.assign(page, {
  nodeType: 9,
  visibilityState: 'visible',
  activeElement: null,
  documentElement: new Node('html'),
  body: new Node('body'),
  images: [],
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  createElement: (name: string) => new Node(name),
  createElementNS: (_: string, name: string) => new Node(name),
  createTextNode: (text: string) => Object.assign(new Node('#text'), { nodeType: 3, textContent: text })
})
const frame = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  __BUILD__: 'test',
  location: new URL('http://localhost/board/tech'),
  innerHeight: 900,
  innerWidth: 1440,
  HTMLIFrameElement: class {},
  HTMLElement: Node,
  ResizeObserver: class {
    observe = () => undefined
    unobserve = () => undefined
    disconnect = () => undefined
  },
  getComputedStyle: () => ({ overflowY: 'visible' }),
  matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  fetch: () => new Promise(() => undefined),
  addEventListener: frame.addEventListener.bind(frame),
  removeEventListener: frame.removeEventListener.bind(frame)
})
Object.defineProperty(globalThis, 'navigator', { value: line, configurable: true })

const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { BoardHead } = await import('../src/app/board/catalog.tsx')
const { boardKeys } = await import('../src/app/board/data.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

const online = () => flushSync(() => frame.dispatchEvent(new Event('online')))
const pass = (ms: number) => {
  for (let left = ms; left > 0; left -= 100) flushSync(() => mock.timers.tick(Math.min(100, left)))
}

let made = 0
let leave = () => undefined as void

function open() {
  const slug = `board${++made}`
  const board = { slug, title: slug, hue: 20, threads: 1, archived: 0, posts: 1, slots: 100 }
  const src = `/api/chat-images/${slug}`
  const card = (name: string) => ({ board: slug, slug: name, subject: name, excerpt: '', thumb: name, opNum: 1, replies: 0, images: 1 })
  const cards = (...thumbs: string[]) => flushSync(() => queryClient.setQueryData(boardKeys.threads(slug), thumbs.map(card)))
  queryClient.setQueryData(boardKeys.boards, { boards: [board] })
  cards(src)
  const box = new Node('div')
  const root = createRoot(box as unknown as Element)
  const head = createElement(BoardHead, { board: board as never, spin: false })
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, head))))
  flushSync(() => undefined)
  leave = () => flushSync(() => root.unmount())
  const img = () => box.all().find((node) => node.nodeName === 'IMG') ?? null
  const answer = (how: 'load' | 'error') => {
    const one = img()
    assert.ok(one, 'no banner is asked for')
    flushSync(() => one.dispatchEvent(new Event(how)))
  }
  return { src, img, answer, cards }
}

beforeEach(() => {
  asked.length = 0
  banner = SEEN
  page.images = []
  line.onLine = true
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
})
afterEach(() => {
  leave()
  mock.timers.reset()
  queryClient.clear()
})

test('a board banner that failed while the line was down comes back once it is online', () => {
  const { src, img, answer } = open()
  line.onLine = false
  answer('error')
  const failed = img()
  pass(300_000)
  assert.equal(img(), failed)
  assert.deepEqual(asked, [src])
  line.onLine = true
  online()
  assert.deepEqual(asked, [src, src])
  const back = img()
  assert.notEqual(back, failed)
  answer('load')
  pass(300_000)
  online()
  pass(300_000)
  assert.equal(img(), back)
  assert.deepEqual(asked, [src, src])
})

test('a banner that is really gone is asked for four times a moment, then no more', () => {
  const { img, answer } = open()
  answer('error')
  online()
  const counts = [0, 2_000, 4_000, 9_000].map((ms) => {
    pass(ms)
    answer('error')
    return asked.length
  })
  assert.deepEqual(counts, [2, 3, 4, 5])
  const last = img()
  pass(300_000)
  assert.equal(asked.length, 5)
  assert.equal(img(), last)
})

test('a banner that loaded is left alone', () => {
  const { src, img, answer } = open()
  const first = img()
  answer('load')
  online()
  pass(300_000)
  assert.equal(img(), first)
  assert.deepEqual(asked, [src])
})

test('a new banner in the place of a failed one is not asked for twice', () => {
  const { src, img, answer, cards } = open()
  answer('error')
  cards(`${src}-new`)
  pass(100)
  assert.equal(img()?.src, `${src}-new`)
  answer('load')
  const second = img()
  online()
  pass(300_000)
  assert.equal(img(), second)
  assert.deepEqual(asked, [src, `${src}-new`])
})

test('a failed banner out of sight waits for the pictures on screen before each new try', () => {
  const { src, img, answer } = open()
  answer('error')
  const failed = img()
  banner = HIDDEN
  const tile = Object.assign(new Node('img'), { complete: false })
  page.images = [tile]
  online()
  pass(1_500)
  assert.equal(img(), failed)
  tile.complete = true
  pass(100)
  assert.deepEqual(asked, [src, src])
  answer('load')
  pass(300_000)
  assert.deepEqual(asked, [src, src])
})

test('a picture on screen that never answers holds a failed banner back for 6 seconds at most', () => {
  const { answer } = open()
  answer('error')
  banner = HIDDEN
  page.images = [Object.assign(new Node('img'), { complete: false })]
  online()
  pass(5_900)
  assert.equal(asked.length, 1)
  pass(100)
  assert.equal(asked.length, 2)
  answer('error')
  pass(300_000)
  assert.equal(asked.length, 3)
})

test('leaving the board ends a waiting try', () => {
  const { answer } = open()
  answer('error')
  banner = HIDDEN
  page.images = [Object.assign(new Node('img'), { complete: false })]
  online()
  leave()
  leave = () => undefined
  pass(300_000)
  assert.equal(asked.length, 1)
})
