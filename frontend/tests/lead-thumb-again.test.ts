import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const page = new EventTarget() as EventTarget & Record<string, unknown>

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
    if (this.nodeName === 'IMG' && value !== this.src && !here.has(value)) asked.push(value)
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
  all(): Node[] {
    return this.childNodes.flatMap((child) => [child, ...child.all()])
  }
}

const asked: string[] = []
let status = 200
const looks: string[] = []
const here = new Set<string>()
class Picture {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  decoding = ''
  set src(src: string) {
    asked.push(src)
    const well = status === 200
    if (well) here.add(src)
    queueMicrotask(() => (well ? this.onload?.() : this.onerror?.()))
  }
  removeAttribute = () => undefined
}
const look = async (src: string, init?: RequestInit) => {
  if (init?.method !== 'HEAD') return new Promise<Response>(() => undefined)
  looks.push(src)
  return new Response(null, { status })
}

const line = { onLine: true, userAgent: 'test' }
Object.assign(page, {
  nodeType: 9,
  visibilityState: 'visible',
  activeElement: null,
  documentElement: new Node('html'),
  body: new Node('body'),
  createElement: (name: string) => new Node(name),
  createElementNS: (_: string, name: string) => new Node(name),
  createTextNode: (text: string) => Object.assign(new Node('#text'), { nodeType: 3, textContent: text })
})
const frame = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  HTMLIFrameElement: class {},
  Image: Picture,
  fetch: look,
  addEventListener: frame.addEventListener.bind(frame),
  removeEventListener: frame.removeEventListener.bind(frame)
})
Object.defineProperty(globalThis, 'navigator', { value: line, configurable: true })

const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { LeadThumb, RowThumb } = await import('../src/app/board/lead-thumb.tsx')

type Look = Parameters<typeof LeadThumb>[0]
let leave = () => undefined as void

function open(look: Look) {
  const box = new Node('span')
  const root = createRoot(box as unknown as Element)
  const show = (next: Look) => flushSync(() => root.render(createElement(LeadThumb, next)))
  show(look)
  leave = () => flushSync(() => root.unmount())
  const img = () => box.all().find((node) => node.nodeName === 'IMG') ?? null
  const answer = (how: 'load' | 'error') => {
    const one = img()
    assert.ok(one, 'no picture is asked for')
    flushSync(() => one.dispatchEvent(new Event(how)))
  }
  const has = (mark: string) => box.all().some((node) => node.attributes.has(mark))
  return { show, img, answer, tile: () => has('data-video-tile'), play: () => has('data-play-mark') }
}

const online = () => flushSync(() => frame.dispatchEvent(new Event('online')))
const turned = (state: string) => {
  page.visibilityState = state
  flushSync(() => page.dispatchEvent(new Event('visibilitychange')))
}
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    flushSync(() => mock.timers.tick(Math.min(250, left)))
    for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
    flushSync(() => undefined)
  }
}
const A = '/api/chat-images/a'

beforeEach(() => {
  asked.length = 0
  looks.length = 0
  here.clear()
  status = 200
  line.onLine = true
  page.visibilityState = 'visible'
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 })
})
afterEach(() => {
  leave()
  mock.timers.reset()
})

test('a picture that failed while the line was down comes back once it is online', async () => {
  const { img, answer } = open({ src: A })
  line.onLine = false
  status = 503
  answer('error')
  assert.equal(img(), null)
  await pass(60_000)
  assert.deepEqual(asked, [A])
  line.onLine = true
  status = 200
  online()
  await pass(2_250)
  assert.deepEqual(asked, [A, A])
  const back = img()
  answer('load')
  assert.equal(img(), back)
  await pass(60_000)
  assert.equal(img(), back)
  assert.deepEqual(asked, [A, A])
})

test('a picture that failed comes back with no event at all', async () => {
  const { img, answer } = open({ src: A })
  status = 503
  answer('error')
  await pass(8_000)
  assert.equal(img(), null)
  status = 200
  await pass(32_000)
  answer('load')
  assert.ok(img())
  assert.deepEqual(asked, [A, A])
})

test('a picture that failed waits in a hidden tab and comes back when it is shown again', async () => {
  const { img, answer } = open({ src: A })
  answer('error')
  turned('hidden')
  await pass(60_000)
  assert.deepEqual([asked.length, looks.length], [1, 0])
  turned('visible')
  await pass(2_250)
  answer('load')
  assert.ok(img())
  assert.equal(asked.length, 2)
})

test('a picture that is really gone is looked for once, then no more', async () => {
  const { img, answer } = open({ src: A })
  status = 404
  answer('error')
  await pass(60_000)
  assert.deepEqual([asked, looks], [[A], [A]])
  online()
  await pass(60_000)
  assert.deepEqual([asked, looks], [[A], [A]])
  assert.equal(img(), null)
})

test('a picture that loaded is left alone by every moment', async () => {
  const { img, answer } = open({ src: A, video: true })
  const first = img()
  answer('load')
  online()
  await pass(20_000)
  turned('hidden')
  turned('visible')
  await pass(20_000)
  assert.equal(img(), first)
  assert.deepEqual([asked, looks], [[A], []])
})

test('a video keeps its tile under a new try, and the play mark waits for the picture', async () => {
  const { img, answer, tile, play } = open({ src: A, video: true })
  assert.deepEqual([tile(), play()], [false, true])
  answer('error')
  assert.deepEqual([tile(), play(), img()], [true, false, null])
  await pass(3_000)
  assert.deepEqual([tile(), play()], [true, false])
  assert.match(img()?.attributes.get('class') ?? '', /absolute inset-0/)
  assert.match(img()?.parentNode?.attributes.get('class') ?? '', /absolute inset-0/)
  answer('error')
  assert.deepEqual([tile(), play(), img()], [true, false, null])
  await pass(3_000)
  const back = img()
  answer('load')
  assert.deepEqual([tile(), play()], [false, true])
  assert.equal(img(), back)
  assert.equal(img()?.attributes.get('class'), 'h-full w-full object-cover')
})

test('another picture in the same place starts fresh', async () => {
  const { show, img, answer } = open({ src: A })
  answer('error')
  show({ src: '/api/chat-images/b' })
  assert.equal(img()?.src, '/api/chat-images/b')
  answer('load')
  online()
  await pass(60_000)
  assert.deepEqual([asked, looks], [[A, '/api/chat-images/b'], []])
})

test('a caller that does its own tries keeps them, with none added', async () => {
  const lost: string[] = []
  const { img, answer } = open({ src: A, side: 160, onBroken: (src) => lost.push(src) })
  answer('error')
  online()
  await pass(60_000)
  assert.deepEqual(lost, [A])
  assert.equal(img(), null)
  assert.deepEqual([asked.length, looks.length], [1, 0])
})

test('a list picture keeps its place when it fails, until the picture is there', async () => {
  const box = new Node('span')
  const root = createRoot(box as unknown as Element)
  flushSync(() => root.render(createElement(RowThumb, { src: A })))
  leave = () => flushSync(() => root.unmount())
  const img = () => box.all().find((node) => node.nodeName === 'IMG')
  const answer = (how: 'load' | 'error') => flushSync(() => img()?.dispatchEvent(new Event(how)))
  const failed = img()
  status = 503
  answer('error')
  await pass(20_000)
  assert.equal(img(), failed)
  status = 200
  await pass(40_000)
  const back = img()
  assert.notEqual(back, failed)
  answer('load')
  online()
  await pass(60_000)
  assert.equal(img(), back)
  assert.deepEqual(asked, Array(2).fill(`${A}?thumb=160`))
})

test('the board list and the board index draw their pictures with it', () => {
  const read = (file: string) => readFileSync(new URL(`../src/app/board/${file}`, import.meta.url), 'utf8')
  for (const file of ['thread-row.tsx', 'index-page.tsx']) {
    assert.match(read(file), /<RowThumb /, file)
    assert.doesNotMatch(read(file), /<img /, file)
  }
})
