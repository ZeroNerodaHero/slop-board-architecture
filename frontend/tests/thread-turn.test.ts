import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/compose.tsx': 'export const BoardDropZone = () => null; export const ReplyComposer = () => null; export const NewThreadDialog = () => null',
  '/NotificationsBell.tsx': 'export const NotificationsBell = () => null',
  '/ThreadPage.tsx': `
    import { useEffect, useState } from 'react'
    import { useParams } from 'react-router-dom'
    let made = 0
    export function ThreadPage({ phone = false }) {
      const [number] = useState(() => ++made)
      const { slug } = useParams()
      useEffect(() => {
        globalThis.thread = { number, phone, slug }
        return () => void (globalThis.thread = null)
      })
      return null
    }`,
  '/ThreadSidebar.tsx': 'export const ThreadSidebar = () => null; export const SideBones = () => null; export const storedListWidth = () => 300',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children',
  '/UserPanel.tsx': 'export const DrawerOpener = () => null',
  '/view-menu.tsx': 'export const ViewMenu = () => null'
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
  var thread: { number: number; phone: boolean; slug: string } | null | undefined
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
  innerWidth: 390,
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
const board = (slug: string) => ({ slug, title: slug, description: '', category: 'misc', hue: 210, slots: 100, threads: 0, posts: 0, images: 0, archived: 0, postMax: 2000 })
globalThis.fetch = (async (input: string | URL | Request) => {
  const { pathname } = new URL(String(input), 'http://localhost')
  if (pathname === '/api/boards') return Response.json({ boards: [board('tech'), board('music'), board('art')], at: 1 })
  const slug = /^\/api\/boards\/(\w+)/.exec(pathname)?.[1]
  return Response.json(slug ? { board: board(slug), threads: [], cards: [], archived: [], next: null, hasMore: false } : {})
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement, useLayoutEffect, useState } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, Route, Routes, useNavigate } = await import('react-router-dom')
const { BoardStage } = await import('../src/app/board/stage.tsx' as string)
const { useIsMobile } = await import('../src/infra/mobile.ts')
const { rowSpotIn, showRowSpot } = await import('../src/infra/keep-place.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const host = nodeOf('div')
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
const seen: string[] = []
function Inner(): ReactNode {
  const mobile = useIsMobile()
  useLayoutEffect(() => {
    seen.push(`inner ${mobile}`)
  }, [mobile])
  return null
}
function Outer(): ReactNode {
  const mobile = useIsMobile()
  useLayoutEffect(() => {
    seen.push(`outer ${mobile}`)
  }, [mobile])
  return createElement('div', { title: seen.push(`drawn ${mobile}`) }, createElement(Inner))
}
store.set(meAtom, null)
const root = createRoot(host as unknown as Element)
const routes = createElement(Routes, null, createElement(Route, { path: '/board/:board', element: createElement(BoardStage) }, createElement(Route, { index: true, element: null }), createElement(Route, { path: ':slug', element: null })))
flushSync(() =>
  root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: ['/board/tech/one'] }, createElement(Way), routes))))
)
after(() => {
  flushSync(() => root.unmount())
  queryClient.clear()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

const turn = async (width: number) => {
  globalThis.innerWidth = width
  for (const run of [...asked.values()].flatMap((heard) => [...heard])) {
    run()
    await Promise.resolve()
  }
}

test('an open thread is the same one after a phone is turned and turned back', async () => {
  await until(() => !!globalThis.thread)
  const { number } = globalThis.thread!
  for (const width of [844, 390, 1100, 600]) {
    await turn(width)
    await until(() => globalThis.thread?.phone === width < 768)
    assert.equal(globalThis.thread?.number, number, `at ${width}`)
  }
})

test('a thread left for its board is a new one when it is opened again', async () => {
  await until(() => !!globalThis.thread)
  const { number } = globalThis.thread!
  flushSync(() => go('/board/tech'))
  await until(() => !globalThis.thread)
  flushSync(() => go('/board/tech/one'))
  await until(() => !!globalThis.thread)
  assert.notEqual(globalThis.thread!.number, number)
})

test('everything that asks for the phone layout hears of a turn at once', async () => {
  const other = createRoot(nodeOf('div') as unknown as Element)
  await turn(390)
  flushSync(() => other.render(createElement(Outer)))
  seen.length = 0
  await turn(1000)
  await until(() => seen.includes('outer false'))
  assert.deepEqual(seen, ['drawn false', 'inner false', 'outer false'])
  flushSync(() => other.unmount())
})

test('a part drawn again before a turn is told keeps the layout of the rest', async () => {
  const other = createRoot(nodeOf('div') as unknown as Element)
  let redraw: (n: number) => void = nothing
  let drawn: boolean | null = null
  const Alone = (): ReactNode => {
    const mobile = useIsMobile()
    const [, set] = useState(0)
    useLayoutEffect(() => {
      redraw = set
      drawn = mobile
    })
    return null
  }
  await turn(1000)
  flushSync(() => other.render(createElement(Alone)))
  globalThis.innerWidth = 390
  flushSync(() => redraw(1))
  assert.equal(drawn, false)
  await turn(390)
  await until(() => drawn === true)
  flushSync(() => other.unmount())
})

function scroller(heights: number[], view = 100, head = 0) {
  const el = {
    scrollTop: 0,
    clientHeight: view,
    get scrollHeight() {
      return head + heights.reduce((sum, one) => sum + one, 0)
    },
    getBoundingClientRect: () => ({ top: 0, bottom: view, height: view })
  }
  const children = heights.map((height, i) => ({
    id: `p${i + 1}`,
    getBoundingClientRect: () => {
      const top = head + heights.slice(0, i).reduce((sum, one) => sum + one, 0) - el.scrollTop
      return { top, bottom: top + height, height }
    }
  }))
  return { el: el as unknown as HTMLElement, list: { children } as unknown as Element }
}

test('the reading place goes by the post and how far into it the view starts', () => {
  const wide = scroller([40, 60, 40, 200, 80])
  wide.el.scrollTop = 130
  const spot = rowSpotIn(wide.el, wide.list)
  assert.deepEqual(spot, { id: 'p3', into: 0.75, below: 0 })
  const narrow = scroller([80, 120, 80, 400, 160], 200, 50)
  showRowSpot(narrow.el, narrow.list, spot)
  assert.equal(narrow.el.scrollTop, 50 + 80 + 120 + 60)
})

test('the top of a thread stays the top and its end stays the end', () => {
  const wide = scroller([40, 60, 40, 200, 80])
  assert.equal(rowSpotIn(wide.el, wide.list), 'top')
  wide.el.scrollTop = 310
  assert.equal(rowSpotIn(wide.el, wide.list), 'end')
  const narrow = scroller([80, 120, 80, 400, 160], 200, 50)
  narrow.el.scrollTop = 300
  showRowSpot(narrow.el, narrow.list, 'top')
  assert.equal(narrow.el.scrollTop, 0)
  showRowSpot(narrow.el, narrow.list, 'end')
  assert.equal(narrow.el.scrollTop, narrow.el.scrollHeight)
})
