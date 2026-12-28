import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, test } from 'node:test'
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
Object.assign(globalThis, { window: globalThis, HTMLIFrameElement: class {}, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true })
const { focusManager, QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { asksChanged } = await import('../src/infra/atoms/ask-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { useAsks } = await import('../src/infra/use-asks.ts')
const { useFilters } = await import('../src/app/board/prefs.tsx')
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } })

const ASKS = '/api/anon-requests'
const FILTERS = '/api/me/board-filters'

const calls: string[] = []
let answers: Record<string, unknown> = {}
let failing = false
let held: (() => void)[] | null = null
const cleanups: (() => void)[] = []
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = init?.method ?? 'GET'
  if (method === 'GET') calls.push(url)
  const body = JSON.stringify(method === 'GET' ? answers[url] : { ok: true })
  const status = failing ? 500 : 200
  const line = held
  if (line) await new Promise<void>((done) => line.push(done))
  return new Response(body, { status, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const pause = () => new Promise((done) => setTimeout(done, 20))
async function settle() {
  await pause()
  while (queryClient.isFetching() > 0) await pause()
  await pause()
}
function hold(): () => void {
  const line: (() => void)[] = []
  held = line
  const release = () => {
    if (held === line) held = null
    line.forEach((done) => done())
  }
  cleanups.push(release)
  return release
}
function comeBack() {
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  focusManager.setFocused(undefined)
}
const asked = (url: string) => calls.filter((call) => call === url).length

function mount(child: ReactNode): () => void {
  const nothing = () => undefined
  const document = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
  const box = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document, addEventListener: nothing, removeEventListener: nothing, textContent: '' }
  const root = createRoot(box as unknown as Element)
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, child))))
  const stop = () => root.unmount()
  cleanups.push(stop)
  return stop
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
  failing = false
  held = null
  answers = { [ASKS]: asksOf('one'), [FILTERS]: { words: ['one'] } }
})

afterEach(() => cleanups.splice(0).forEach((clean) => clean()))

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

  test(`${name} wait until it is known who is here`, async () => {
    const stop = mount(createElement(Hook))
    await settle()
    store.set(viewerUnsureAtom, true)
    comeBack()
    await settle()
    const waiting = asked(url)
    store.set(viewerUnsureAtom, false)
    await settle()
    stop()
    assert.deepEqual([waiting, asked(url)], [1, 2])
  })

  test(`${name} wait for the name when coming back signed out`, async () => {
    const stop = mount(createElement(Hook))
    await settle()
    store.set(meAtom, undefined)
    comeBack()
    await settle()
    const waiting = asked(url)
    store.set(meAtom, 'bob')
    await settle()
    stop()
    assert.deepEqual([waiting, asked(url)], [1, 2])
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

for (const [name, fails] of [
  ['is on its way', false],
  ['fails', true]
] as const) {
  test(`signing out hides requests read before the name was known while the next answer ${name}`, async () => {
    store.set(meAtom, undefined)
    const stop = mount(createElement(Asks))
    await settle()
    store.set(meAtom, 'ann')
    await settle()
    assert.deepEqual(seen.asks, ['one'])
    answers = { [ASKS]: asksOf() }
    failing = fails
    const release = fails ? () => undefined : hold()
    store.set(meAtom, null)
    await (fails ? settle() : pause())
    const shown = seen.asks
    release()
    await settle()
    stop()
    assert.equal(shown, undefined)
  })
}

test('a page that loads signed out asks for requests once', async () => {
  store.set(meAtom, undefined)
  const stop = mount(createElement(Asks))
  await settle()
  store.set(meAtom, null)
  await settle()
  stop()
  assert.equal(asked(ASKS), 1)
  assert.deepEqual(seen.asks, ['one'])
})

for (const [name, first, second, firstIds, secondIds] of [
  ['signing in', null, 'ann', ['guest'], ['one']],
  ['signing out', 'ann', null, ['one'], ['guest']]
] as const) {
  test(`a request sent while ${name} is not shown after changing back`, async () => {
    store.set(meAtom, first)
    answers = { [ASKS]: asksOf(...firstIds) }
    const stop = mount(createElement(Asks))
    await settle()
    answers = { [ASKS]: asksOf(...secondIds) }
    const late = hold()
    comeBack()
    await pause()
    held = null
    store.set(meAtom, second)
    await pause()
    await pause()
    assert.deepEqual(seen.asks, secondIds)
    late()
    await settle()
    assert.deepEqual(seen.asks, secondIds)
    answers = { [ASKS]: asksOf(...firstIds) }
    const release = hold()
    store.set(meAtom, first)
    await pause()
    const shown = seen.asks
    release()
    await settle()
    stop()
    assert.equal(shown, undefined)
    assert.deepEqual(seen.asks, firstIds)
  })

  test(`a request sent while ${name} that answers after changing back is dropped`, async () => {
    store.set(meAtom, first)
    answers = { [ASKS]: asksOf(...firstIds) }
    const stop = mount(createElement(Asks))
    await settle()
    answers = { [ASKS]: asksOf(...secondIds) }
    const late = hold()
    comeBack()
    await pause()
    held = null
    store.set(meAtom, second)
    await pause()
    await pause()
    answers = { [ASKS]: asksOf(...firstIds) }
    store.set(meAtom, first)
    await pause()
    late()
    await settle()
    stop()
    assert.deepEqual(seen.asks, firstIds)
  })
}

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
