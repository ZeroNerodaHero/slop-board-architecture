import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'
registerHooks({ load(url, context, next) {
  if (!url.endsWith('.tsx')) return next(url, context)
  const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
  let src = readFileSync(fileURLToPath(url), 'utf8')
  if (url.endsWith('/SwipeDrawer.tsx')) src = src.replace("import { createPortal } from 'react-dom';", "const createPortal = (el) => { globalThis.log.push(/\\binvisible\\b/.test(el.props.className) ? 'hidden' : 'shown'); return null };")
  return { format: 'module', source: ts.transpileModule(src, { compilerOptions }).outputText, shortCircuit: true }
} })
await import('./alias.ts')
const nothing = () => undefined
type FakeNode = Record<string, unknown>
const heard = new EventTarget()
const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }) as EventTarget & FakeNode
const nodeOf = (name: string): FakeNode => ({
  nodeType: 1,
  nodeName: name.toUpperCase(),
  tagName: name.toUpperCase(),
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: page,
  style: { setProperty: nothing, removeProperty: nothing },
  dataset: {},
  textContent: '',
  classList: { toggle: nothing, add: nothing, remove: nothing },
  querySelector: () => null,
  querySelectorAll: () => [],
  contains: () => false,
  getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  ...Object.fromEntries(['focus', 'scrollTo', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'append', 'prepend', 'remove', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing]))
})
Object.assign(page, { createElement: nodeOf, createElementNS: (_: string, name: string) => nodeOf(name), createTextNode: () => ({ nodeType: 3, ownerDocument: page }), documentElement: nodeOf('html'), body: nodeOf('body'), head: nodeOf('head') })

Object.assign(globalThis, { log: [], document: page, window: Object.assign(heard, { document: page, setTimeout, clearTimeout, location: { pathname: '/' }, history: { state: null, pushState: nothing, replaceState: nothing, back: nothing }, matchMedia: () => ({ matches: true, addEventListener: nothing, removeEventListener: nothing }), HTMLElement: class {}, HTMLIFrameElement: class {} }), HTMLElement: class {}, HTMLIFrameElement: class {}, location: { pathname: '/' }, history: { state: null, pushState: nothing, replaceState: nothing, back: nothing } })
const { createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { SwipeDrawer } = await import('../src/shared-components/SwipeDrawer.tsx')
const seen = (globalThis as unknown as { log: string[] }).log
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

test('a drawer that closes stays drawn until it has slid out, every time', async () => {
  for (const side of ['left', 'right']) {
    const root = createRoot(nodeOf('div') as unknown as Element)
    const draw = (open: boolean) => flushSync(() => root.render(createElement(SwipeDrawer, { side, stack: 'group', open, onOpenChange: nothing, label: 'x', children: () => null } as never)))
    draw(false)
    await wait(260)
    assert.equal(seen.at(-1), 'hidden')
    for (let i = 0; i < 2; i += 1) {
      draw(true)
      await wait(260)
      draw(false)
      assert.equal(seen.at(-1), 'shown')
      await wait(100)
      assert.equal(seen.at(-1), 'shown')
      await wait(200)
      assert.equal(seen.at(-1), 'hidden')
    }
    flushSync(() => root.unmount())
  }
})
