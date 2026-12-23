import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
type Listener = (event: unknown) => void
interface FakeNode {
  [key: string]: unknown
  nodeName: string
  textContent: string
  parentNode: FakeNode | null
  kids: FakeNode[]
  marks: Record<string, string>
  heard: { type: string; run: Listener; capture: boolean }[]
}
const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }

function nodeOf(name: string, nodeType = 1): FakeNode {
  const node: FakeNode = {
    nodeType,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    dataset: {},
    textContent: '',
    parentNode: null,
    kids: [],
    marks: {},
    heard: [],
    focus: nothing,
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    setAttribute: (key: string, value: string) => void (node.marks[key] = String(value)),
    removeAttribute: (key: string) => void delete node.marks[key],
    addEventListener: (type: string, run: Listener, options?: boolean | { capture?: boolean }) =>
      void node.heard.push({ type, run, capture: typeof options === 'object' ? options.capture === true : options === true }),
    removeEventListener: nothing,
    removeChild: (kid: FakeNode) => {
      node.kids = node.kids.filter((one) => one !== kid)
      kid.parentNode = null
    },
    appendChild: (kid: FakeNode) => {
      kid.parentNode?.kids.splice(kid.parentNode.kids.indexOf(kid), 1)
      kid.parentNode = node
      node.kids.push(kid)
    },
    insertBefore: (kid: FakeNode, before: FakeNode) => {
      kid.parentNode?.kids.splice(kid.parentNode.kids.indexOf(kid), 1)
      kid.parentNode = node
      node.kids.splice(node.kids.indexOf(before), 0, kid)
    }
  }
  return node
}
page.createElement = (name: string) => nodeOf(name)
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = (text: string) => Object.assign(nodeOf('#text', 3), { textContent: text, nodeValue: text })

class Watcher {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  location: new URL('http://localhost/'),
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  matchMedia: () => ({ matches: true, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: Object.assign(page, { documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' })
})

const calls: string[] = []
let pending = false
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  const method = init?.method ?? 'GET'
  if (method !== 'GET') calls.push(`${method} ${path}`)
  const body = path === '/api/groups' ? [] : path === '/api/groups/trending' ? { updated_at: 0, groups: [] } : { pending }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement, useLayoutEffect } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { authDialogAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { PhoneGroups } = await import('../src/app/home/phone-groups.tsx')

const group = (name: string, mine: boolean) => ({ name, slug: name, title: name, tag: 7, badge: 'tag', color: '#3fb950', text_color: null, about: 'words', members: 3, public: true, mine, icon: null, banner: null, score: 1 })
const groups = [group('mine', true), group('open', false)]

let at = ''
function Where() {
  const { pathname } = useLocation()
  useLayoutEffect(() => {
    at = pathname
  })
  return null
}

const inside = (node: FakeNode): FakeNode[] => [node, ...node.kids.flatMap(inside)]
const words = (node: FakeNode): string => node.textContent + node.kids.map(words).join('')

function mount() {
  const box = nodeOf('div')
  const root = createRoot(box as unknown as Element)
  const parts = [createElement(Where, { key: 'where' }), createElement(PhoneGroups, { key: 'groups', groups, failed: false, retry: nothing })]
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, parts)))))
  const cards = inside(box).filter((node) => node.nodeName === 'LI')
  const tap = (target: FakeNode) => {
    const event = { type: 'click', target, button: 0, detail: 1, timeStamp: Date.now(), bubbles: true, cancelable: true, defaultPrevented: false, preventDefault: nothing, stopPropagation: nothing }
    for (const capture of [true, false]) for (const one of box.heard) if (one.type === 'click' && one.capture === capture) flushSync(() => one.run(event))
  }
  return { cards, tap, close: () => flushSync(() => root.unmount()) }
}
const part = (card: FakeNode, name: string) => card.kids.find((kid) => kid.nodeName === name)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const settle = () => pause(40)
async function until(ok: () => boolean) {
  for (let i = 0; i < 500 && !ok(); i++) await pause(10)
}

beforeEach(() => {
  calls.length = 0
  pending = false
  at = ''
  flushSync(() => {
    store.set(meAtom, 'ann')
    store.set(authDialogAtom, null)
  })
})
after(() => {
  queryClient.clear()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

test('a tap anywhere on the card link opens the group and joins nothing', async () => {
  const count = inside(part(mount().cards[1]!, 'A')!).length
  assert.ok(count > 8)
  for (let i = 0; i < count; i++) {
    const { cards, tap, close } = mount()
    assert.equal(at, '/')
    tap(inside(part(cards[1]!, 'A')!)[i]!)
    await until(() => at !== '/')
    assert.equal(at, '/groups/open')
    assert.deepEqual(calls, [])
    close()
  }
})

test('a tap on join joins that group and opens nothing', async () => {
  const { cards, tap, close } = mount()
  tap(part(cards[1]!, 'BUTTON')!)
  await until(() => calls.length > 0)
  await settle()
  assert.deepEqual(calls, ['POST /api/groups/open/join'])
  assert.equal(at, '/')
  close()
})

test('a join that waits for a yes says asked', async () => {
  pending = true
  const { cards, tap, close } = mount()
  const join = part(cards[1]!, 'BUTTON')!
  assert.equal(words(join), 'join')
  tap(join)
  await until(() => words(join) === 'asked')
  assert.equal(words(join), 'asked')
  close()
})

test('signed out, join asks for a log in and nothing else', async () => {
  flushSync(() => store.set(meAtom, null))
  const { cards, tap, close } = mount()
  tap(part(cards[1]!, 'BUTTON')!)
  await until(() => store.get(authDialogAtom) !== null)
  await settle()
  assert.ok(store.get(authDialogAtom))
  assert.deepEqual(calls, [])
  assert.equal(at, '/')
  close()
})

test('a tap on joined neither leaves nor opens', async () => {
  const { cards, tap, close } = mount()
  assert.equal(part(cards[0]!, 'BUTTON'), undefined)
  const joined = part(cards[0]!, 'SPAN')!
  assert.equal(words(joined), 'joined')
  tap(joined)
  await settle()
  assert.deepEqual(calls, [])
  assert.equal(at, '/')
  close()
})

test('the link and the button are siblings that never lie over each other', () => {
  const { cards, close } = mount()
  for (const card of cards) {
    const link = part(card, 'A')!
    assert.deepEqual(inside(link).filter((node) => node.nodeName === 'BUTTON'), [])
    assert.equal(card.kids.length, 2)
  }
  close()
  const src = readFileSync(new URL('../src/app/home/phone-groups.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /absolute inset-0|after:|before:|z-10/)
})
