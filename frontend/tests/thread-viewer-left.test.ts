import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/compose.tsx': 'export const BoardDropZone = ({ children }) => children; export const ReplyComposer = () => null',
  '/attach-row.tsx': `
    import { useOpenMedia } from '@/shared-components/media-context'
    export function PostAttachments({ post }) {
      const open = useOpenMedia()
      globalThis.openPicture = () => open('p:' + post.images[0].id)
      return null
    }`,
  '/phone-thread.tsx': 'export const PhonePost = () => null; export const PhoneThreadHead = () => null',
  '/quotes.tsx': 'export const AuthorMark = () => null; export const PostText = () => null; export const backlinkCounts = () => new Map()',
  '/ChatLine.tsx': 'export const LineActions = () => null; export const ReplyQuote = () => null; export const clock = () => ""; export const stamp = () => ""',
  '/MediaView.tsx': `
    import { useEffect } from 'react'
    export function MediaView({ items, at }) {
      useEffect(() => {
        globalThis.viewer = items[at].id
        return () => void (globalThis.viewer = null)
      })
      return null
    }`,
  '/PersonCard.tsx': 'export const PersonCard = () => null',
  '/ThreadSidebar.tsx': 'export const ThreadListSheet = () => null; export const SideBones = () => null; export const storedListWidth = () => 300',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children'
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

const nothing = () => undefined
type FakeNode = Record<string, unknown> & { children: FakeNode[] }

declare global {
  var openPicture: (() => boolean) | undefined
  var viewer: string | null | undefined
}

const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const nodeOf = (name: string): FakeNode => {
  const children: FakeNode[] = []
  const put = (child: FakeNode, before: FakeNode | null) => {
    if (children.includes(child)) children.splice(children.indexOf(child), 1)
    children.splice(before ? children.indexOf(before) : children.length, 0, child)
  }
  return {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    dataset: {},
    textContent: '',
    children,
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, width: 0, height: 0 }),
    focus: nothing,
    addEventListener: nothing,
    removeEventListener: nothing,
    setAttribute: nothing,
    removeAttribute: nothing,
    appendChild: (child: FakeNode) => put(child, null),
    insertBefore: put,
    removeChild: (child: FakeNode) => void children.splice(children.indexOf(child), 1)
  }
}
const asked = new Map<string, Set<() => void>>()
page.createElement = nodeOf
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page, children: [] })
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: globalThis,
  innerWidth: 1280,
  innerHeight: 800,
  location: new URL('http://localhost/board/tech/one'),
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing,
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  MutationObserver: class {
    observe = nothing
    disconnect = nothing
  },
  ResizeObserver: class {
    observe = nothing
    unobserve = nothing
    disconnect = nothing
  },
  matchMedia: (query: string) => {
    const heard = asked.get(query) ?? new Set()
    asked.set(query, heard)
    return {
      get matches() {
        return query === '(max-width: 767.98px)' && globalThis.innerWidth < 768
      },
      addEventListener: (_: string, run: () => void) => void heard.add(run),
      removeEventListener: (_: string, run: () => void) => void heard.delete(run)
    }
  },
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: { ...page, documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})
const board = { slug: 'tech', title: 'tech', description: '', category: 'misc', hue: 210, slots: 100, threads: 2, posts: 2, images: 0, archived: 0, postMax: 2000 }
globalThis.fetch = (async (input: string | URL | Request) => {
  const { pathname } = new URL(String(input), 'http://localhost')
  const slug = /^\/api\/boards\/tech\/threads\/(\w+)$/.exec(pathname)?.[1]
  if (!slug) return Response.json(pathname.endsWith('/mine') ? { postIds: [] } : {})
  const post = { id: slug === 'one' ? 1 : 2, text: slug, at: 1, op: true, images: [{ id: `picture-${slug}`, aspect: 1 }], audio: null, file: null, reply: null }
  return Response.json({ board, thread: { subject: slug, archived: false, closed: false, posts: [post], hasMoreAfter: false } })
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement, useLayoutEffect } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, Route, Routes, useNavigate } = await import('react-router-dom')
const { ThreadPage } = await import('../src/app/board/ThreadPage.tsx' as string)
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const until = async (done: () => boolean) => {
  for (let i = 0; i < 500 && !done(); i += 1) await new Promise((next) => setImmediate(next))
  assert.ok(done(), 'timed out')
}
let go: (to: string) => void = nothing
function Way(): ReactNode {
  const navigate = useNavigate()
  useLayoutEffect(() => {
    go = navigate
  })
  return null
}
store.set(meAtom, null)
const root = createRoot(nodeOf('div') as unknown as Element)
const thread = createElement(ThreadPage, { spec: board, cards: [], total: 2, loading: false, listOpen: false, onList: nothing })
const routes = createElement(Routes, null, createElement(Route, { path: '/board/:board/:slug', element: thread }))
flushSync(() =>
  root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: ['/board/tech/one'] }, createElement(Way), routes))))
)
after(() => {
  flushSync(() => root.unmount())
  queryClient.clear()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
const visit = async (slug: string) => {
  globalThis.openPicture = undefined
  flushSync(() => go(`/board/tech/${slug}`))
  await until(() => !!globalThis.openPicture)
  for (let i = 0; i < 20; i += 1) await new Promise((next) => setImmediate(next))
}

test('a picture left open in a thread is closed when you come back to it', async () => {
  await until(() => !!globalThis.openPicture)
  flushSync(() => void globalThis.openPicture!())
  await until(() => globalThis.viewer === 'picture-one')
  await visit('two')
  assert.equal(globalThis.viewer, null)
  await visit('one')
  assert.equal(globalThis.viewer, null)
  flushSync(() => void globalThis.openPicture!())
  await until(() => globalThis.viewer === 'picture-one')
})
