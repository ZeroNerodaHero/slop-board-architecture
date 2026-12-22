import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactElement } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/Face.tsx': 'export const Face = () => null',
  '/ComposerSlot.tsx': 'export function ComposerSlot(props) { globalThis.composer = props; return null }',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children'
}

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('/shield/dm-crypto.ts')) return { format: 'module', source: 'export const sendSealed = (...asked) => globalThis.sealed(...asked)', shortCircuit: true }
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
type FakeNode = Record<string, unknown>
const made: FakeNode[] = []
const page: FakeNode = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
const nodeOf = (name: string): FakeNode => {
  const node: FakeNode = {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    children: [],
    parentElement: null,
    scrollTo: nothing,
    dataset: {},
    textContent: '',
    open: false,
    showModal: () => void (node.open = true),
    close: () => {
      if (!node.open) return
      node.open = false
      setTimeout(() => (propsOf(node)?.onClose as (() => void) | undefined)?.(), 0)
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
    animate: () => ({ cancel: nothing, finished: Promise.resolve() }),
    focus: nothing,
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
const documentElement = { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }
Object.assign(globalThis, {
  window: globalThis,
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  MutationObserver: class {
    observe = nothing
    disconnect = nothing
  },
  ResizeObserver: class {
    observe = nothing
    unobserve = nothing
    disconnect = nothing
  },
  Image: class {
    onerror = nothing
    set src(_: string) {
      queueMicrotask(() => this.onerror())
    }
  },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: { ...page, documentElement, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})


const keys: (string | null)[] = []
let lost = false
let hold: Promise<void> | null = null
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  if (init.method !== 'POST' || !String(input).startsWith('/api/dm/')) return Response.json({ lines: [] })
  keys.push(new Headers(init.headers).get('idempotency-key'))
  await hold
  if (lost) throw new TypeError('Failed to fetch')
  return Response.json({ id: keys.length, from: 'ann', to: 'bob', text: 'ok', at: 1, images: [], reply: null }, { status: 201 })
}) as typeof fetch

const sealedKeys: string[] = []
Object.assign(globalThis, {
  sealed: async (_name: string, _text: string, _reply: number | null, _parts: unknown, key: string) => {
    keys.push(key)
    sealedKeys.push(key)
    await hold
    return lost ? 'lost' : null
  }
})

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { openDm, patchShield, selectDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await new Promise((next) => setTimeout(next, 10))
  assert.ok(done(), 'timed out')
  await new Promise((next) => setTimeout(next, 30))
}

interface Probe {
  field: (slot: object) => ReactElement<{ value: string; onChange: (e: unknown) => void }>
  send: ReactElement<{ children: ReactElement<{ 'aria-busy'?: boolean }> }>
}
const probe = () => (globalThis as unknown as { composer: Probe }).composer
const box = () => probe().field({}).props
const type = (value: string) => flushSync(() => box().onChange({ target: { value }, currentTarget: { value } }))
const idle = () => !probe().send.props.children.props['aria-busy']
const submit = () => {
  const form = made.findLast((node) => node.nodeName === 'FORM' && propsOf(node)?.onSubmit)!
  flushSync(() => (propsOf(form)!.onSubmit as (e: unknown) => void)({ preventDefault: nothing }))
}
const press = async () => {
  const before = keys.length
  submit()
  await until(() => keys.length === before + 1 && idle())
}

const person = (name: string) => ({ id: name, name, avatar: null, verified: false, bio: '', presence: 'offline' as const })
store.set(meAtom, 'ann')
const root = createRoot(nodeOf('div') as unknown as Element)
flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(FriendChat))))))
flushSync(() => {
  openDm(person('cat'))
  openDm(person('bob'))
})
after(() => {
  flushSync(() => root.unmount())
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

async function lose() {
  keys.length = 0
  type('ok')
  lost = true
  await press()
  lost = false
  assert.equal(box().value, 'ok')
}

test('a direct message left in the box keeps its key, also over a thread switch', async () => {
  await lose()
  flushSync(() => selectDm('cat'))
  assert.equal(box().value, '')
  flushSync(() => selectDm('bob'))
  await press()
  assert.equal(keys[1], keys[0])
  assert.equal(box().value, '')
  type('ok')
  await press()
  assert.notEqual(keys[2], keys[0])
})

for (const [what, letGo] of [['emptied', ''], ['changed', 'ok then']] as const) {
  test(`a direct message typed again after the box was ${what} gets a new key`, async () => {
    await lose()
    type(letGo)
    type('ok')
    await press()
    assert.notEqual(keys[1], keys[0])
  })
}

test('a direct message emptied and typed again while the first is out gets a new key', async () => {
  keys.length = 0
  type('ok')
  let free: () => void = nothing
  hold = new Promise((done) => (free = done))
  lost = true
  submit()
  await until(() => keys.length === 1)
  type('')
  type('ok')
  free()
  hold = null
  await until(idle)
  lost = false
  await press()
  assert.notEqual(keys[1], keys[0])
})

test('an encrypted direct message keeps its key while left alone, and gets a new one once let go', async () => {
  flushSync(() => patchShield('bob', { on: true }))
  sealedKeys.length = 0
  await lose()
  await press()
  assert.equal(box().value, '')
  assert.equal(sealedKeys[1], sealedKeys[0])
  for (const letGo of ['', 'ok then']) {
    sealedKeys.length = 0
    await lose()
    type(letGo)
    type('ok')
    await press()
    assert.equal(sealedKeys.length, 2)
    assert.notEqual(sealedKeys[1], sealedKeys[0])
  }
  flushSync(() => patchShield('bob', { on: false }))
})
