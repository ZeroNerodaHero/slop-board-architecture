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
  createElement: (name: string) => new Node(name),
  createElementNS: (_: string, name: string) => new Node(name),
  createTextNode: (text: string) => Object.assign(new Node('#text'), { nodeType: 3, textContent: text })
})
const frame = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  HTMLIFrameElement: class {},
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
const pass = (ms: number) => {
  for (let left = ms; left > 0; left -= 100) flushSync(() => mock.timers.tick(Math.min(100, left)))
}
const A = '/api/chat-images/a'

beforeEach(() => {
  asked.length = 0
  line.onLine = true
  page.visibilityState = 'visible'
  mock.timers.enable({ apis: ['setTimeout'] })
})
afterEach(() => {
  leave()
  mock.timers.reset()
})

test('a picture that failed while the line was down comes back once it is online', () => {
  const { img, answer } = open({ src: A })
  line.onLine = false
  answer('error')
  assert.equal(img(), null)
  pass(300_000)
  assert.deepEqual(asked, [A])
  line.onLine = true
  online()
  assert.deepEqual(asked, [A, A])
  const back = img()
  answer('load')
  assert.equal(img(), back)
  pass(300_000)
  assert.equal(img(), back)
  assert.deepEqual(asked, [A, A])
})

test('a picture that failed comes back when the tab is shown again', () => {
  const { img, answer } = open({ src: A })
  answer('error')
  turned('hidden')
  pass(300_000)
  assert.equal(asked.length, 1)
  turned('visible')
  answer('load')
  assert.ok(img())
  assert.equal(asked.length, 2)
})

test('a picture that is really gone is asked for at 0, 2, 6 and 15 seconds, then no more until the next moment', () => {
  const { img, answer } = open({ src: A })
  answer('error')
  pass(300_000)
  assert.equal(asked.length, 1)
  for (const before of [1, 5]) {
    online()
    const counts = [0, 1_900, 100, 3_900, 100, 8_900, 100, 300_000].map((ms) => {
      pass(ms)
      if (img()) answer('error')
      return asked.length - before
    })
    assert.deepEqual(counts, [1, 1, 2, 2, 3, 3, 4, 4])
    assert.equal(img(), null)
  }
})

test('a picture that loaded is left alone by every moment', () => {
  const { img, answer } = open({ src: A, video: true })
  const first = img()
  answer('load')
  online()
  pass(20_000)
  turned('hidden')
  turned('visible')
  pass(20_000)
  assert.equal(img(), first)
  assert.deepEqual(asked, [A])
})

test('a try still under way is not started over', () => {
  const { img, answer } = open({ src: A })
  answer('error')
  online()
  const trying = img()
  pass(300_000)
  online()
  pass(300_000)
  assert.equal(img(), trying)
  assert.equal(asked.length, 2)
})

test('a request left over from the outage that fails late is asked for once more', () => {
  const { img, answer } = open({ src: A })
  online()
  pass(60_000)
  assert.equal(asked.length, 1)
  answer('error')
  assert.equal(asked.length, 2)
  answer('error')
  assert.equal(img(), null)
  pass(300_000)
  assert.equal(asked.length, 2)
})

test('a video keeps its tile under a new try, and the play mark waits for the picture', () => {
  const { img, answer, tile, play } = open({ src: A, video: true })
  assert.deepEqual([tile(), play()], [false, true])
  answer('error')
  assert.deepEqual([tile(), play(), img()], [true, false, null])
  online()
  assert.deepEqual([tile(), play()], [true, false])
  assert.match(img()?.attributes.get('class') ?? '', /absolute inset-0/)
  assert.match(img()?.parentNode?.attributes.get('class') ?? '', /absolute inset-0/)
  answer('error')
  assert.deepEqual([tile(), play(), img()], [true, false, null])
  pass(2_000)
  const back = img()
  answer('load')
  assert.deepEqual([tile(), play()], [false, true])
  assert.equal(img(), back)
  assert.equal(img()?.attributes.get('class'), 'h-full w-full object-cover')
})

test('another picture in the same place starts fresh', () => {
  const { show, img, answer } = open({ src: A })
  answer('error')
  show({ src: '/api/chat-images/b' })
  assert.equal(img()?.src, '/api/chat-images/b')
  answer('load')
  online()
  assert.deepEqual(asked, [A, '/api/chat-images/b'])
})

test('a caller that does its own tries keeps them, with none added', () => {
  const lost: string[] = []
  const { img, answer } = open({ src: A, onBroken: (src) => lost.push(src) })
  answer('error')
  online()
  pass(300_000)
  assert.deepEqual(lost, [A])
  assert.equal(img(), null)
  assert.equal(asked.length, 1)
})

test('a list picture keeps its place when it fails, and each moment asks for it four times at most', () => {
  const box = new Node('span')
  const root = createRoot(box as unknown as Element)
  flushSync(() => root.render(createElement(RowThumb, { src: A })))
  leave = () => flushSync(() => root.unmount())
  const img = () => box.all().find((node) => node.nodeName === 'IMG')
  const answer = (how: 'load' | 'error') => flushSync(() => img()?.dispatchEvent(new Event(how)))
  const failed = img()
  answer('error')
  pass(300_000)
  assert.equal(img(), failed)
  assert.equal(asked.length, 1)
  online()
  const counts = [0, 2_000, 4_000, 9_000, 300_000].map((ms) => {
    pass(ms)
    answer('error')
    return asked.length
  })
  assert.deepEqual(counts, [2, 3, 4, 5, 5])
  online()
  const back = img()
  assert.notEqual(back, failed)
  answer('load')
  pass(300_000)
  online()
  pass(300_000)
  assert.equal(img(), back)
  assert.deepEqual(asked, Array(6).fill(`${A}?thumb=160`))
})

test('the board list and the board index draw their pictures with it', () => {
  const read = (file: string) => readFileSync(new URL(`../src/app/board/${file}`, import.meta.url), 'utf8')
  for (const file of ['thread-row.tsx', 'index-page.tsx']) {
    assert.match(read(file), /<RowThumb /, file)
    assert.doesNotMatch(read(file), /<img /, file)
  }
})
