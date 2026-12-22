import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-virtuoso') return { url: 'data:text/javascript,export const Virtuoso = (props) => { globalThis.list = props; return null }', shortCircuit: true }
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
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(new EventTarget(), { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: nothing, remove: nothing, toggle: nothing }, style: { setProperty: nothing }, dataset: {} } })
})
globalThis.fetch = (async () => Response.json({ lines: [] })) as typeof fetch

const react = createRequire(import.meta.url)('react') as typeof import('react')
const live = react.useSyncExternalStore
react.useSyncExternalStore = (listen, now, server) => live(listen, now, server ?? now)
const { createElement } = react
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { store } = await import('../src/infra/store.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { ChatPanel } = await import('../src/shared-components/ChatPanel.tsx' as string)

type Line = { id: string; text: string }
type List = { data: Line[]; firstItemIndex: number; itemContent: (index: number, line: Line) => ReactNode }

const said = (channel: string, count: number) =>
  Array.from({ length: count }, (_, n) => ({ id: `${1000 + n}-0`, channel, from: 'ann', text: `${channel} ${n}`, at: 1000 + n * 90_000, verified: true, groups: [], avatar: null, image: null, images: [] }))
const page = (node: ReactNode) =>
  renderToStaticMarkup(createElement(Provider, { store }, createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, null, node))))

const room = serverChat('cats')
const listOf = (channel: string) => {
  room.showChannel(channel)
  page(createElement(ChatPanel, { name: 'cats', channel }))
  return (globalThis as unknown as { list: List }).list
}
const draw = (list: List, index: number, line: Line) => page(list.itemContent(index, line))

room.showChannel('long')
room.seedChannels({ long: said('long', 50), short: said('short', 3) } as never)

test('a row the list still holds after a switch to a shorter channel is kept out of sight', () => {
  const long = listOf('long')
  const short = listOf('short')
  assert.equal(long.data.length, 50)
  assert.equal(short.data.length, 3)
  for (const n of [3, 4, 49]) {
    const row = draw(short, long.firstItemIndex + n, long.data[n]!)
    assert.match(row, /^<div class="invisible">/)
    assert.match(row, new RegExp(`long ${n}<`))
  }
})

test('a row the page has is drawn in sight', () => {
  const short = listOf('short')
  for (const [n, line] of short.data.entries()) {
    const row = draw(short, short.firstItemIndex + n, line)
    assert.match(row, /^<div style="padding-top:/)
    assert.match(row, new RegExp(`short ${n}<`))
  }
})
