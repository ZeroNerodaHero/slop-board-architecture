import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/compose.tsx': `
    import { useEffect, useLayoutEffect, useState } from 'react'
    import { resumeShown, resumeWaiting } from '@/app/board/drafts'
    let made = 0
    export const BoardDropZone = () => null
    export const ReplyComposer = () => null
    export function NewThreadDialog(props) {
      const [form] = useState(() => ({ number: ++made, resumed: resumeWaiting(props.board) }))
      useLayoutEffect(() => resumeShown(props.board), [props.board])
      useEffect(() => {
        globalThis.form = { ...props, ...form }
        return () => void (globalThis.form = null)
      })
      return null
    }`,
  '/NotificationsBell.tsx': 'export const NotificationsBell = () => null',
  '/ThreadPage.tsx': 'export const ThreadPage = () => null',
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
type Props = Record<string, unknown>
type FakeNode = Record<string, unknown> & { children: FakeNode[] }

declare global {
  var form: { number: number; board: string; resumed: string | null; onClose: () => void } | null | undefined
}

const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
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
  location: new URL('http://localhost/board/tech'),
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
const { createElement, useLayoutEffect } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, Route, Routes, useNavigate } = await import('react-router-dom')
const { BoardStage } = await import('../src/app/board/stage.tsx' as string)
const { resumeLater } = await import('../src/app/board/drafts.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const host = nodeOf('div')
const all = (node: FakeNode): FakeNode[] => (node.children ?? []).flatMap((child) => [child, ...all(child)])
const newThread = () => all(host).find((node) => propsOf(node)?.id === 'board-new-thread' && !propsOf(node)?.disabled)
const until = async (done: () => boolean) => {
  for (let i = 0; i < 500 && !done(); i += 1) await new Promise((next) => setImmediate(next))
  assert.ok(done(), 'timed out')
}
const act = (run: () => void) => flushSync(run)
let go: (to: string) => void = nothing
function Way(): ReactNode {
  const navigate = useNavigate()
  useLayoutEffect(() => {
    go = navigate
  })
  return null
}
store.set(meAtom, null)
const root = createRoot(host as unknown as Element)
const routes = createElement(Routes, null, createElement(Route, { path: '/board/:board', element: createElement(BoardStage) }), createElement(Route, { path: '/board/:board/archive', element: createElement(BoardStage) }))
act(() =>
  root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: ['/board/tech'] }, createElement(Way), routes))))
)
after(() => {
  act(() => root.unmount())
  queryClient.clear()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

const turn = async (width: number) => {
  globalThis.innerWidth = width
  act(() => asked.forEach((heard) => heard.forEach((run) => run())))
  await until(() => !!newThread())
}
const press = async () => {
  await until(() => !!newThread())
  act(() => (propsOf(newThread()!)!.onClick as () => void)())
  await until(() => !!globalThis.form)
}
afterEach(async () => {
  act(() => globalThis.form?.onClose())
  await until(() => !globalThis.form)
  act(() => go('/board/tech'))
  await turn(390)
})

test('the new thread form stays open, the same one, when a phone is turned and turned back', async () => {
  await press()
  const { number } = globalThis.form!
  for (const width of [844, 390, 844, 390]) {
    await turn(width)
    assert.equal(globalThis.form?.number, number, `at ${width}`)
  }
})

test('the form opened on a wide window stays when the window gets narrow', async () => {
  await turn(1000)
  await press()
  const { number } = globalThis.form!
  await turn(600)
  assert.equal(globalThis.form?.number, number)
})

test('a form that was closed stays closed after a turn', async () => {
  await press()
  act(() => globalThis.form!.onClose())
  for (const width of [844, 390]) {
    await turn(width)
    assert.ok(!globalThis.form, `at ${width}`)
  }
})

test('a draft picked for another board opens there, on a phone and on a computer', async () => {
  for (const [width, to] of [[390, 'music'], [1000, 'art']] as const) {
    act(() => go('/board/tech'))
    await turn(width)
    await press()
    resumeLater(to, `draft-${width}`)
    act(() => go(`/board/${to}`))
    await until(() => globalThis.form?.board === to)
    assert.equal(globalThis.form!.resumed, `draft-${width}`)
    act(() => globalThis.form!.onClose())
    await until(() => !globalThis.form)
  }
})
