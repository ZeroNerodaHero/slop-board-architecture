import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children',
  '/thread-preview.tsx': 'export const ThreadPreview = () => null'
}

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const probe = Object.entries(PROBES).find(([name]) => url.endsWith(name))?.[1]
    if (probe) return { format: 'module', source: probe, shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const TALL = 600
const SLIDE = 200
const nothing = () => undefined
const heard = new Map<string, Set<() => void>>()
const hear = (name: string, fn: () => void) => void heard.set(name, (heard.get(name) ?? new Set()).add(fn))
const unhear = (name: string, fn: () => void) => void heard.get(name)?.delete(fn)
type Props = Record<string, unknown>
type Kid = { nodeValue?: string; textContent?: string; kids?: Kid[] }
type FakeNode = Record<string, unknown> & { style: Record<string, unknown>; open: boolean; close: () => void; kids: Kid[] }
const made: FakeNode[] = []
const page: Props = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
const wordsIn = (node: Kid): string => node.nodeValue ?? (node.kids?.length ? node.kids.map(wordsIn).join('') : (node.textContent ?? ''))
const nodeOf = (name: string): FakeNode => {
  const without = (kid: Kid) => node.kids.filter((one) => one !== kid)
  const put = (kid: Kid, next?: Kid) => {
    const rest = without(kid)
    const at = next ? rest.indexOf(next) : rest.length
    node.kids = [...rest.slice(0, at), kid, ...rest.slice(at)]
  }
  const node: FakeNode = {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    dataset: {},
    textContent: '',
    kids: [],
    open: false,
    showModal: () => void (node.open = true),
    close: () => {
      if (!node.open) return
      node.open = false
      setTimeout(() => (propsOf(node)?.onClose as ((e: unknown) => void) | undefined)?.({ stopPropagation: nothing }), 0)
    },
    querySelector: (selector: string) => made.findLast((one) => `#${propsOf(one)?.id}` === selector) ?? null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 390, height: TALL }),
    animate: () => ({ cancel: nothing, finished: Promise.resolve() }),
    focus: () => void (page.activeElement = node),
    addEventListener: nothing,
    removeEventListener: nothing,
    setAttribute: nothing,
    removeAttribute: nothing,
    appendChild: put,
    insertBefore: put,
    removeChild: (kid: Kid) => void (node.kids = without(kid))
  }
  made.push(node)
  return node
}
page.createElement = nodeOf
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = (nodeValue: string) => ({ nodeType: 3, ownerDocument: page, nodeValue })
page.body = nodeOf('body')
Object.assign(globalThis, {
  window: globalThis,
  CSS: { escape: (word: string) => word },
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  ResizeObserver: class {
    observe = nothing
    unobserve = nothing
    disconnect = nothing
  },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: hear,
  removeEventListener: unhear,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing,
  document: {
    ...page,
    addEventListener: hear,
    removeEventListener: unhear,
    documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    visibilityState: 'visible'
  }
})
globalThis.fetch = (async () => Response.json({})) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { NewThreadDialog } = await import('../src/app/board/compose.tsx')
const { dropDraft, readDrafts } = await import('../src/app/board/drafts.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const find = (id: string) => made.findLast((node) => propsOf(node)?.id === id)
const live = (id: string): FakeNode => {
  const node = find(id)
  assert.ok(node, id)
  return node
}
const press = (id: string) => flushSync(() => (propsOf(live(id))!.onClick as () => void)())
const pass = (ms: number) => flushSync(() => mock.timers.tick(ms))
const form = () => live('new-thread-dialog')
const question = () => live('thread-keep')

let closed = 0
let leave: () => void = nothing

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })
  closed = 0
  store.set(meAtom, 'ann')
  for (const draft of readDrafts()) dropDraft(draft.id)
  const root = createRoot(nodeOf('div') as unknown as Element)
  const dialog = createElement(NewThreadDialog, { board: 'tech', boardTitle: 'tech', postMax: 2000, initialFile: null, onClose: () => void (closed += 1) })
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, dialog)))))
  leave = () => flushSync(() => root.unmount())
  flushSync(() => (propsOf(live('thread-subject'))!.onChange as (e: unknown) => void)({ target: { value: 'my words' } }))
})
afterEach(() => {
  leave()
  mock.timers.reset()
  made.length = 0
  queryClient.clear()
})

function dragDown() {
  const grab = made.findLast((node) => propsOf(node)?.['data-sheet-grab'] === '')
  assert.ok(grab)
  const currentTarget = { closest: () => form(), setPointerCapture: nothing }
  const send = (what: string, clientY: number, timeStamp: number) =>
    flushSync(() => (propsOf(grab)![what] as (e: unknown) => void)({ button: 0, pointerId: 1, clientY, timeStamp, currentTarget }))
  send('onPointerDown', 100, 0)
  send('onPointerMove', 400, 500)
  send('onPointerUp', 400, 1000)
  assert.equal(form().style.transform, 'translateY(100%)')
  pass(SLIDE)
}

test('a form dragged down comes back when its writer stays', () => {
  dragDown()
  assert.equal(question().open, true)
  question().close()
  pass(1)
  assert.equal(form().open, true)
  assert.equal(form().style.transform, '')
  assert.equal(closed, 0)
})

test('a form dragged down again after staying asks again and comes back again', () => {
  for (let i = 0; i < 2; i += 1) {
    dragDown()
    assert.equal(question().open, true)
    question().close()
    pass(1)
    assert.equal(form().style.transform, '')
  }
  assert.equal(closed, 0)
})

for (const [id, kept] of [['thread-keep-yes', ['my words']], ['thread-keep-no', []]] as const)
  test(`a form dragged down closes on ${kept.length ? 'keep draft' : 'discard'} without coming back`, () => {
    dragDown()
    press(id)
    assert.equal(form().open, false)
    pass(1)
    assert.equal(closed, 1)
    assert.deepEqual(
      readDrafts().map((draft) => draft.subject),
      kept
    )
  })

const focused = () => propsOf(page.activeElement as FakeNode)?.id

test('the question about a draft opens on keep draft', () => {
  press('new-thread-close')
  assert.equal(focused(), 'thread-keep-yes')
})

test('the question about deleting a draft still opens on no', () => {
  pass(600)
  press('thread-tab-drafts')
  press('thread-draft-delete')
  assert.equal(focused(), 'draft-delete-no')
})

const subjects = () => readDrafts().map((draft) => draft.subject)
const type = (value: string) => flushSync(() => (propsOf(live('thread-subject'))!.onChange as (e: unknown) => void)({ target: { value } }))
const pageGoes = () => [...(heard.get('pagehide') ?? [])].forEach((fn) => fn())

test('a discarded thread stays gone when the page goes away', () => {
  press('new-thread-close')
  press('thread-keep-no')
  pageGoes()
  assert.deepEqual(subjects(), [])
})

test('an open draft deleted from the list stays gone when the page goes away', () => {
  pass(600)
  type('my words and more')
  press('thread-tab-drafts')
  assert.deepEqual(subjects(), ['my words'])
  press('thread-draft-delete')
  press('draft-delete-yes')
  pass(1)
  assert.deepEqual(subjects(), [])
  pageGoes()
  assert.deepEqual(subjects(), [])
})

test('words waiting in the form are saved once when the page goes away', () => {
  type('my words and more')
  pageGoes()
  assert.deepEqual(subjects(), ['my words and more'])
  for (const draft of readDrafts()) dropDraft(draft.id)
  pageGoes()
  assert.deepEqual(subjects(), [])
})

test('a saved draft reads saved, also minutes later and when it is opened again', () => {
  const label = () => wordsIn(live('thread-draft-status'))
  assert.equal(label(), 'saving...')
  pass(600)
  assert.deepEqual(subjects(), ['my words'])
  assert.equal(label(), 'saved')
  pass(5 * 60_000)
  assert.equal(label(), 'saved')
  type('my words and more')
  assert.equal(label(), 'saving...')
  pass(600)
  assert.equal(label(), 'saved')
  press('thread-tab-drafts')
  assert.equal(label(), '')
  press('thread-blank')
  assert.equal(label(), '')
  press('thread-tab-drafts')
  press('thread-resume')
  assert.equal(label(), 'saved')
  type('')
  pass(600)
  assert.deepEqual(subjects(), [])
  assert.equal(label(), '')
})
