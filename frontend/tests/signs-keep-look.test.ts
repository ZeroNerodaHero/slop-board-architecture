import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

registerHooks({
  resolve: (specifier, context, next) => next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context),
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
class Box {
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  ownerDocument = page
  style = { setProperty: nothing, removeProperty: nothing }
  nodeName: string
  tagName: string
  kids: (Box | Words)[] = []
  attrs = new Map<string, string>()
  scrollWidth = 0
  clientWidth = 0
  addEventListener = nothing
  removeEventListener = nothing
  constructor(name: string) {
    this.nodeName = this.tagName = name.toUpperCase()
  }
  get textContent(): string {
    return this.kids.map((kid) => kid.textContent).join('')
  }
  set textContent(text: string) {
    this.kids = text ? [new Words(text)] : []
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, String(value))
  }
  removeAttribute(name: string) {
    this.attrs.delete(name)
  }
  appendChild(kid: Box | Words) {
    return this.insertBefore(kid, null)
  }
  insertBefore(kid: Box | Words, before: Box | Words | null) {
    this.kids = this.kids.filter((one) => one !== kid)
    this.kids.splice(before ? this.kids.indexOf(before) : this.kids.length, 0, kid)
    return kid
  }
  removeChild(kid: Box | Words) {
    this.kids = this.kids.filter((one) => one !== kid)
    return kid
  }
}
class Words {
  nodeType = 3
  ownerDocument = page
  nodeValue: string
  constructor(text: string) {
    this.nodeValue = text
  }
  get textContent() {
    return this.nodeValue
  }
}
const page: Record<string, unknown> = Object.assign(new EventTarget(), {
  nodeType: 9,
  nodeName: '#document',
  activeElement: null,
  visibilityState: 'visible',
  createElement: (name: string) => new Box(name),
  createElementNS: (_: string, name: string) => new Box(name),
  createTextNode: (text: string) => new Words(text),
  documentElement: { classList: { add: nothing, remove: nothing, toggle: nothing }, style: { setProperty: nothing }, dataset: {} }
})
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(new EventTarget(), { location: new URL('http://localhost/'), HTMLIFrameElement: class {}, setInterval: () => 0, clearInterval: nothing, matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }) }),
  location: new URL('http://localhost/'),
  document: page
})
globalThis.fetch = (async () => Response.json({})) as typeof fetch

const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { FACES, signsIn } = await import('../src/shared-components/about/sign-font.ts')
const { markedPieces, signPieces } = await import('../src/shared-components/direction-marks.ts')
const { classifiedThreads } = await import('../src/app/home/bulletin-service.ts')
const { Marked } = await import('../src/app/search/Marked.tsx' as string)
const { ThreadRow } = await import('../src/app/board/thread-row.tsx' as string)

const REDRAWS = 30
const row = (n: number, long = 60) => `${n} ${String.fromCodePoint(0x1f54a, 0x1f385, 0x2764, 0x1f54a, 0x2764).repeat(long)}`
const card = (n: number, views: number) => ({ board: 'tech', slug: 'abc', subject: row(n, 30), opText: `${row(n, 30)} below`, opNum: 1, opName: null, replies: 0, images: 0, views, createdAt: 1, lastPostAt: 1, excerpt: '', thumb: null, last: [] })

const everyNode = (box: Box): (Box | Words)[] => box.kids.flatMap((kid) => (kid instanceof Box ? [kid, ...everyNode(kid)] : [kid]))
const inParts = (box: Box) => everyNode(box).some((node) => node instanceof Box && node.attrs.get('class') === FACES.parts)

const standing: (() => void)[] = []
function place() {
  const box = new Box('div')
  const root = createRoot(box as unknown as Element)
  const leave = () => flushSync(() => root.unmount())
  standing.push(leave)
  return { box, leave, draw: (node: ReactNode) => flushSync(() => root.render(createElement(MemoryRouter, null, node))) }
}
const Said = ({ text, pieces }: { text: string; pieces: (text: string) => ReactNode }) => createElement('p', null, pieces(text))

let now = 0
let texts = 0
beforeEach(() => {
  now += 5_000
  texts += 1_000
  mock.method(performance, 'now', () => now)
})
afterEach(() => {
  for (const leave of standing.splice(0)) leave()
  mock.restoreAll()
})

const PLACES: Record<string, (n: number, turn: number) => ReactNode> = {
  'a short text': (n) => createElement(Said, { text: row(n), pieces: (text) => signPieces(text) }),
  'a long text': (n) => createElement(Said, { text: row(n), pieces: (text) => markedPieces(text) }),
  'a found text': (n) => createElement(Marked, { text: row(n), words: 'none' }),
  'a thread in the list': (n, turn) => createElement(ThreadRow, { card: card(n, turn), color: '#fff', onOpen: nothing }),
  'a found thread in the list': (n, turn) => createElement(ThreadRow, { card: card(n, turn), color: '#fff', words: 'below', onOpen: nothing })
}

for (const [name, shown] of Object.entries(PLACES))
  test(`${name}: a long row of signs keeps its look when the page is drawn again`, () => {
    const at = place()
    at.draw(shown(texts, 0))
    const first = everyNode(at.box)
    assert.equal(inParts(at.box), false)
    for (let turn = 1; turn <= REDRAWS; turn += 1) {
      now += 20
      at.draw(shown(texts, turn))
      assert.equal(inParts(at.box), false, `drawn again ${turn} times`)
    }
    const last = new Set(everyNode(at.box))
    assert.deepEqual([first.length, first.filter((node) => !last.has(node)).length], [last.size, 0])
  })

test('each place counts once, a new place after the time is in parts at once, and the first ones keep their look', () => {
  const text = (n: number) => createElement(Said, { text: row(n), pieces: (words) => signPieces(words) })
  const copies = Array.from({ length: 9 }, () => place())
  for (const { draw } of copies) draw(text(texts))
  const looks = copies.map(({ box }) => inParts(box))
  assert.deepEqual([looks[0], looks.at(-1)], [false, true])
  for (const { draw } of copies) draw(text(texts))
  assert.deepEqual(copies.map(({ box }) => inParts(box)), looks)
  const [first] = copies
  first!.draw(text(texts + 1))
  assert.equal(inParts(first!.box), true)
  assert.equal(first!.box.textContent, row(texts + 1))
})

const KINDS = { accents: [0x1f54a, 0x301, 0x1f385], keycaps: [0x1f54a, 0x20e3, 0x1f385], circles: [0x1f54a, 0x20dd, 0x1f385], joiners: [0x1f54a, 0x1f385, 0x2764, 0x1f54a, 0x2764, 0x200d, 0x20] }
for (const [name, codes] of Object.entries(KINDS))
  for (const pieces of [signPieces, markedPieces])
    test(`a row of signs with ${name} counts once for each place too (${pieces.name})`, () => {
      const text = `${texts} ${String.fromCodePoint(...codes).repeat(60)}`
      const said = () => createElement(Said, { text, pieces: (words) => pieces(words) })
      const first = place()
      first.draw(said())
      const nodes = everyNode(first.box)
      for (let turn = 1; turn <= REDRAWS; turn += 1) {
        now += 20
        first.draw(said())
        assert.equal(inParts(first.box), false, `drawn again ${turn} times`)
      }
      assert.deepEqual(everyNode(first.box), nodes)
      now += 5_000
      const copies = Array.from({ length: 9 }, () => place())
      for (const { draw } of copies) draw(said())
      const looks = copies.map(({ box }) => inParts(box))
      assert.deepEqual([looks[0], looks.at(-1)], [false, true])
      for (const { draw } of [first, ...copies]) draw(said())
      assert.deepEqual([first, ...copies].map(({ box }) => inParts(box)), [false, ...looks])
      for (const { box } of copies) assert.equal(box.textContent, text)
    })

test('a text that leaves the page and comes back is counted again', () => {
  const looks = Array.from({ length: 9 }, () => {
    const at = place()
    at.draw(createElement(Said, { text: row(texts), pieces: (words) => markedPieces(words) }))
    const look = inParts(at.box)
    at.leave()
    standing.pop()
    return look
  })
  assert.deepEqual([looks[0], looks.at(-1)], [false, true])
})

test('the threads of the home page are put together again without counting their long rows of signs', () => {
  for (let views = 0; views < REDRAWS; views += 1) classifiedThreads([{ color: '#fff', cards: [card(texts, views) as never] }], [])
  assert.equal(signsIn(card(texts, 0).opText), 'late')
})
