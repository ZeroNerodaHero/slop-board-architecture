import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { mock } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { FunctionComponent } from 'react'
import ts from 'typescript'

type FakeNode = Record<string, unknown>
type Answer = Response | (() => Response)
export interface Ask {
  path: string
  at: number
  signal: AbortSignal | null
  headers: Headers
  older?: boolean
}

const nothing = () => undefined
const IMPORTS = `import { useEffect } from 'react'; const shows = (what) => { useEffect(() => { if (!what) return; globalThis.shown.push(what); return () => void globalThis.shown.splice(globalThis.shown.indexOf(what), 1) }, [what]); return null };`

export const stage = {
  shown: [] as string[],
  reports: [] as string[],
  asks: [] as Ask[],
  phone: false,
  press: nothing as () => void,
  answer: (() => says(200, {})) as (path: string, search: URLSearchParams) => Answer,
  line: null as (() => void)[] | null,
  holds: /./,
  hangs: false
}

export const says = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
export const down = () => says(503, { error: 'down' })
const cut = (): Response => {
  throw new TypeError('failed to fetch')
}
export const FAILURES: [string, () => Response][] = [
  ['a cut connection', cut],
  ['a 500', () => says(500, { error: 'broke' })],
  ['a 502 page', () => new Response('<html></html>', { status: 502 })],
  ['a web page', () => new Response('<!doctype html><title>log in</title>', { headers: { 'content-type': 'text/html' } })]
]

const heard = new EventTarget()
const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [], elementFromPoint: () => null, getElementById: () => null }) as EventTarget & FakeNode
const nodeOf = (name: string): FakeNode => ({
  nodeType: 1,
  nodeName: name.toUpperCase(),
  tagName: name.toUpperCase(),
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: page,
  style: { setProperty: nothing, removeProperty: nothing },
  dataset: {},
  textContent: '',
  scrollTop: 0,
  classList: { toggle: nothing, add: nothing, remove: nothing },
  querySelector: () => null,
  querySelectorAll: () => [],
  contains: () => false,
  closest: () => null,
  getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  ...Object.fromEntries(['focus', 'scrollTo', 'showModal', 'close', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'append', 'prepend', 'remove', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing]))
})

const port = { onmessage: null as ((e: { data: object }) => void) | null, start: nothing, close: nothing, postMessage: nothing }
export const event = (data: object) => port.onmessage?.({ data })
export const link = (on: boolean) => event({ kind: 'phase', phase: on ? 'open' : 'closed' })

export const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}
export const pass = async (ms: number) => {
  const step = ms > 60_000 ? 1_000 : ms > 3_000 ? 250 : 50
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left))
    await settle()
  }
}
export const hold = () => (stage.line = [])
export const release = async (held: (() => void)[]) => {
  stage.line = null
  for (const go of held) go()
  await settle()
}
export const focus = () => void heard.dispatchEvent(new Event('focus'))
export const see = async (state: 'visible' | 'hidden') => {
  page.visibilityState = state
  page.dispatchEvent(new Event('visibilitychange'))
  await pass(50)
}

export let go: (to: string) => void = nothing
export let leave: () => void = nothing

function emptied(source: string, written: string): string {
  const own = [...source.matchAll(/^export (?:const|function|class) (\w+)/gm)].map((found) => found[1]!)
  const passed = [...source.matchAll(/^export \{([^}]+)\}/gm)].flatMap((found) => found[1]!.split(',').map((name) => name.trim().split(' as ').at(-1)!))
  const names = [...own, ...passed].filter((name) => name && !name.startsWith('type ') && !new RegExp(`export (?:const|function) ${name}\\b`).test(written))
  return `${written}; const none = () => null; export { ${names.map((name) => `none as ${name}`).join(', ')} }`
}

export async function setStage(stubs: [RegExp, string][], at: string, real: RegExp | null = null) {
  registerHooks({
    resolve: (specifier, context, next) => next(specifier.endsWith('/shared-components/About') ? `${specifier}.tsx` : /^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}${existsSync(new URL(`${specifier}.tsx`, context.parentURL)) ? '.tsx' : '.ts'}` : specifier, context),
    load(url, context, next) {
      const stub = stubs.find(([file]) => file.test(url))
      if (stub && !real) return { format: 'module', source: IMPORTS + stub[1], shortCircuit: true }
      if (!stub && !url.endsWith('.tsx')) return next(url, context)
      if (real && !real.test(url)) return { format: 'module', source: emptied(readFileSync(fileURLToPath(url), 'utf8'), IMPORTS + (stub?.[1] ?? '')), shortCircuit: true }
      const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
      return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
    }
  })
  await import('./alias.ts')

  Object.assign(page, { createElement: nodeOf, createElementNS: (_: string, name: string) => nodeOf(name), createTextNode: () => ({ nodeType: 3, ownerDocument: page }), documentElement: nodeOf('html'), body: nodeOf('body'), head: nodeOf('head') })
  class Watcher {
    observe = nothing
    unobserve = nothing
    disconnect = nothing
  }
  const kept = new Map<string, string>()
  Object.assign(globalThis, {
    shown: stage.shown,
    stage,
    window: globalThis,
    document: page,
    location: new URL(`http://local${at}`),
    localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
    matchMedia: () => ({ get matches() { return stage.phone }, addEventListener: nothing, removeEventListener: nothing }),
    HTMLIFrameElement: class {},
    HTMLElement: class {},
    Element: class {},
    MutationObserver: Watcher,
    ResizeObserver: Watcher,
    IntersectionObserver: Watcher,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: nothing,
    getComputedStyle: () => ({ overflowY: '' }),
    scrollTo: nothing,
    addEventListener: heard.addEventListener.bind(heard),
    removeEventListener: heard.removeEventListener.bind(heard),
    dispatchEvent: heard.dispatchEvent.bind(heard),
    SharedWorker: class { port = port }
  })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: (_: string, body: string) => stage.reports.push(body) > 0 } })
  AbortSignal.timeout = (ms) => {
    const cutOff = new AbortController()
    setTimeout(() => cutOff.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms).unref()
    return cutOff.signal
  }
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(String(input), 'http://local/')
    stage.asks.push({ path: pathname, at: Date.now(), signal: init?.signal ?? null, headers: new Headers(init?.headers) })
    const answer = stage.answer(pathname, searchParams)
    const line = stage.holds.test(pathname) ? stage.line : null
    if (stage.hangs) await new Promise((_, stop) => init?.signal?.addEventListener('abort', () => stop(init.signal!.reason)))
    if (line) await new Promise<void>((next) => line.push(next))
    return typeof answer === 'function' ? answer() : answer
  }) as typeof fetch
}

export async function openPage(at: string, pages: Record<string, FunctionComponent>) {
  const [{ Provider }, { createElement, useEffect }, { flushSync }, { createRoot }, { MemoryRouter, Route, Routes, useNavigate }, { store }, { QueryClientProvider }, { queryClient }] = await Promise.all([
    import('jotai'),
    import('react'),
    import('react-dom'),
    import('react-dom/client'),
    import('react-router-dom'),
    import('../src/infra/store.ts'),
    import('@tanstack/react-query'),
    import('../src/infra/query-client.ts')
  ])
  const Go = () => {
    const navigate = useNavigate()
    useEffect(() => void (go = (to) => flushSync(() => void navigate(to))), [navigate])
    return null
  }
  const routes = createElement(Routes, null, ...Object.entries({ ...pages, '*': () => null }).map(([path, Page]) => createElement(Route, { key: path, path, element: createElement(Page) })))
  const root = createRoot(nodeOf('div') as unknown as Element)
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: [at] }, routes, createElement(Go))))))
  leave = () => {
    leave = nothing
    flushSync(() => root.unmount())
  }
  await settle()
}
