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

const PDFJS = 'export const GlobalWorkerOptions = {}; export const getDocument = () => ({ promise: new Promise((open) => globalThis.pdfs.push(() => open({ numPages: 2, destroy: async () => {} }))) })'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'pdfjs-dist') return { url: `data:text/javascript,${encodeURIComponent(PDFJS)}`, shortCircuit: true }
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

const nothing = () => undefined
type Props = Record<string, unknown>
type FakeNode = Record<string, unknown> & { style: Record<string, unknown>; open: boolean; close: () => void }
const made: FakeNode[] = []
const page: Props = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
const nodeOf = (name: string): FakeNode => {
  const node: FakeNode = {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    dataset: {},
    textContent: '',
    open: false,
    showModal: () => void (node.open = true),
    close: () => {
      if (!node.open) return
      node.open = false
      setTimeout(() => (propsOf(node)?.onClose as ((e: unknown) => void) | undefined)?.({ stopPropagation: nothing }), 0)
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 390, height: 600 }),
    animate: () => ({ cancel: nothing, finished: Promise.resolve() }),
    focus: nothing,
    load: nothing,
    addEventListener: nothing,
    removeEventListener: nothing,
    setAttribute: nothing,
    removeAttribute: nothing,
    appendChild: nothing,
    insertBefore: nothing,
    removeChild: nothing
  }
  made.push(node)
  return node
}
page.createElement = nodeOf
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })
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
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: {
    ...page,
    addEventListener: nothing,
    removeEventListener: nothing,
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

const pdfs: (() => void)[] = []
Object.assign(globalThis, { pdfs })
const held = new Set<string>()
const real = { make: URL.createObjectURL, free: URL.revokeObjectURL }
let count = 0
let leave: () => void = nothing

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] })
  held.clear()
  count = 0
  URL.createObjectURL = () => {
    const url = `blob:${++count}`
    held.add(url)
    return url
  }
  URL.revokeObjectURL = (url) => void held.delete(url)
  store.set(meAtom, 'ann')
  for (const draft of readDrafts()) dropDraft(draft.id)
})
afterEach(() => {
  leave()
  leave = nothing
  mock.timers.reset()
  Object.assign(URL, { createObjectURL: real.make, revokeObjectURL: real.free })
  made.length = 0
  pdfs.length = 0
  queryClient.clear()
})

const settled = () => new Promise((done) => setImmediate(done))
const lengths = () => made.filter((node) => node.nodeName === 'VIDEO' && node.onloadedmetadata)

function pick(initialFile: File) {
  const root = createRoot(nodeOf('div') as unknown as Element)
  const dialog = createElement(NewThreadDialog, { board: 'tech', boardTitle: 'tech', postMax: 2000, initialFile, onClose: nothing })
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, dialog)))))
  leave = () => {
    leave = nothing
    flushSync(() => root.unmount())
  }
}

const KINDS = {
  video: {
    file: () => new File(['x'], 'clip.mp4', { type: 'video/mp4' }),
    waits: () => lengths().length === 1,
    reads: () => Object.assign(lengths()[0]!, { duration: 4 }) && (lengths()[0]!.onloadedmetadata as () => void)()
  },
  pdf: {
    file: () => new File(['x'], 'paper.pdf', { type: 'application/pdf' }),
    waits: () => pdfs.length === 1,
    reads: () => pdfs[0]!()
  }
}

for (const [kind, { file, waits, reads }] of Object.entries(KINDS)) {
  const ready = async () => {
    for (let i = 0; i < 100 && !waits(); i++) await settled()
    assert.ok(waits(), `the ${kind} is being read`)
  }

  test(`a ${kind} picked in a form that is left before it was read is let go`, async () => {
    pick(file())
    await ready()
    leave()
    reads()
    for (let i = 0; i < 10; i++) await settled()
    assert.ok(count > 0, 'an address was made')
    assert.deepEqual([...held], [])
  })

  test(`a ${kind} picked in a form that stays is held until the form is left`, async () => {
    pick(file())
    await ready()
    reads()
    for (let i = 0; i < 10; i++) await settled()
    assert.ok(held.size > 0, 'the form shows the file')
    leave()
    for (let i = 0; i < 10; i++) await settled()
    assert.deepEqual([...held], [])
  })
}
