import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')
Object.assign(globalThis, { window: globalThis, HTMLIFrameElement: class {} })
const { focusManager, QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { asksChanged } = await import('../src/infra/atoms/ask-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { useAsks } = await import('../src/infra/use-asks.ts')
const { useFilters } = await import('../src/app/board/prefs.tsx')

const ASKS = '/api/anon-requests'
const FILTERS = '/api/me/board-filters'

const calls: string[] = []
let answers: Record<string, unknown> = {}
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = init?.method ?? 'GET'
  if (method === 'GET') calls.push(url)
  return new Response(JSON.stringify(method === 'GET' ? answers[url] : { ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const pause = () => new Promise((done) => setTimeout(done, 20))
async function settle() {
  await pause()
  while (queryClient.isFetching() > 0) await pause()
  await pause()
}
const asked = (url: string) => calls.filter((call) => call === url).length

function mount(child: ReactNode): () => void {
  const nothing = () => undefined
  const document = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
  const box = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document, addEventListener: nothing, removeEventListener: nothing, textContent: '' }
  const root = createRoot(box as unknown as Element)
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, child))))
  return () => root.unmount()
}

const seen: { asks?: string[]; words?: string[]; change?: (word: string, on: boolean) => Promise<void> } = {}
const note = (next: typeof seen) => void Object.assign(seen, next)
function Asks() {
  note({ asks: useAsks().data?.requests.map((item) => item.id) })
  return null
}
function Filters() {
  const { filters, change } = useFilters()
  note({ words: filters.words, change })
  return null
}

const asksOf = (...ids: string[]) => ({ requests: ids.map((id) => ({ id, board: 'tech', slug: 'a', postId: 1, status: 'pending', incoming: true })) })

beforeEach(async () => {
  store.set(meAtom, 'ann')
  queryClient.clear()
  calls.length = 0
  answers = { [ASKS]: asksOf('one'), [FILTERS]: { words: ['one'] } }
})

after(() => queryClient.clear())

for (const [name, url, Hook] of [
  ['requests', ASKS, Asks],
  ['filters', FILTERS, Filters]
] as const) {
  test(`a part of the page that mounts later does not ask for ${name} again`, async () => {
    const first = mount(createElement(Hook))
    await settle()
    const second = mount(createElement(Hook))
    await settle()
    first()
    second()
    assert.equal(asked(url), 1)
  })

  test(`coming back to the tab asks for ${name} again`, async () => {
    const stop = mount(createElement(Hook))
    await settle()
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await settle()
    stop()
    focusManager.setFocused(undefined)
    assert.equal(asked(url), 2)
  })

  test(`signing out and back in asks for ${name} again`, async () => {
    const stop = mount(createElement(Hook))
    await settle()
    store.set(meAtom, null)
    await settle()
    calls.length = 0
    answers = { [ASKS]: asksOf('one', 'two'), [FILTERS]: { words: ['one', 'two'] } }
    store.set(meAtom, 'ann')
    await settle()
    stop()
    assert.equal(asked(url), 1)
    assert.deepEqual(name === 'requests' ? seen.asks : seen.words, ['one', 'two'])
  })
}

test('signing out does not keep requests that were read before the name was known', async () => {
  store.set(meAtom, undefined)
  const stop = mount(createElement(Asks))
  await settle()
  store.set(meAtom, 'ann')
  await settle()
  answers = { [ASKS]: asksOf() }
  store.set(meAtom, null)
  await settle()
  stop()
  assert.deepEqual(seen.asks, [])
})

test('an answered or arriving request shows at once', async () => {
  const stop = mount(createElement(Asks))
  await settle()
  answers = { [ASKS]: asksOf('one', 'two') }
  asksChanged()
  await settle()
  stop()
  assert.deepEqual(seen.asks, ['one', 'two'])
})

test('hiding a word shows at once', async () => {
  const stop = mount(createElement(Filters))
  await settle()
  answers = { [FILTERS]: { words: ['one', 'two'] } }
  await seen.change?.('two', true)
  await settle()
  stop()
  assert.deepEqual(seen.words, ['one', 'two'])
})
