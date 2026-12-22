import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/Tooltip.tsx': 'export const Tooltip = ({ children }) => children',
  '/thread-preview.tsx': 'export const ThreadPreview = () => null'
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
    style: { setProperty: nothing },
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
  document: { ...page, documentElement, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement, useLayoutEffect, useState } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { NewThreadDialog } = await import('../src/app/board/compose.tsx')
const { dropDraft, readDrafts, resumeLater, saveDraft } = await import('../src/app/board/drafts.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const wait = (ms: number) => new Promise((next) => setTimeout(next, ms))
const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await wait(10)
  assert.ok(done(), 'timed out')
  await wait(30)
}

const board = { shown: false, path: '', show: nothing as (open: boolean) => void }
let leave: () => void = nothing
let uploads = 0
const posted: Record<string, unknown>[] = []
let answer: (ok: boolean) => void = nothing

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (!String(input).endsWith('/threads')) return reply({ id: `up-${(uploads += 1)}` })
  posted.push(JSON.parse(String(init?.body)))
  const ok = await new Promise<boolean>((done) => (answer = done))
  return ok ? reply({ thread: { slug: 'made' } }) : reply({ error: 'slow down' }, 429)
}) as typeof fetch

const live = (id: string): Props => {
  const hit = made.findLast((node) => propsOf(node)?.id === id)
  const props = hit && propsOf(hit)
  assert.ok(props, id)
  return props
}
const press = (id: string) => flushSync(() => (live(id).onClick as () => void)())
const type = (id: string, value: string) => flushSync(() => (live(id).onChange as (e: unknown) => void)({ target: { value } }))
const pick = async (name: string) => {
  const input = made.findLast((node) => propsOf(node)?.type === 'file')
  assert.ok(input)
  const change = propsOf(input)?.onChange as (e: unknown) => void
  change({ target: { files: [new File(['x'], name, { type: 'image/png' })], value: '' } })
  await wait(60)
}
const drafts = () => readDrafts().map((draft) => [draft.subject, draft.text])
const listed = () => {
  const tab = live('thread-tab-drafts').children as ReactNode[]
  return (tab[1] as { props: { children: number } }).props.children
}

function Board() {
  const [open, setOpen] = useState(true)
  const path = useLocation().pathname
  useLayoutEffect(() => {
    Object.assign(board, { shown: open, path, show: (next: boolean) => flushSync(() => setOpen(next)) })
  })
  return open ? createElement(NewThreadDialog, { board: 'tech', boardTitle: 'tech', postMax: 2000, initialFile: null, onClose: () => setOpen(false) }) : null
}

function open() {
  const root = createRoot(nodeOf('div') as unknown as Element)
  const tree = createElement(MemoryRouter, { initialEntries: ['/board/tech'] }, createElement(Board))
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, tree))))
  leave = () => {
    leave = nothing
    flushSync(() => root.unmount())
  }
}

async function fill(subject = 'hello', text = 'first') {
  await pick('one.png')
  type('thread-subject', subject)
  type('thread-text', text)
}

async function start() {
  const before = posted.length
  press('thread-send')
  await until(() => posted.length === before + 1)
}

async function close() {
  press('new-thread-close')
  await until(() => !board.shown)
}

beforeEach(() => {
  posted.length = 0
  uploads = 0
  store.set(meAtom, 'ann')
  for (const draft of readDrafts()) dropDraft(draft.id)
  open()
})
afterEach(() => {
  leave()
  made.length = 0
  queryClient.clear()
})

test('closing at once while a send fails keeps the words and the picture', async () => {
  await fill()
  await start()
  await close()
  answer(false)
  await wait(100)
  assert.deepEqual(drafts(), [['hello', 'first']])
  assert.equal(readDrafts()[0]?.media[0]?.name, 'one.png')
  assert.equal(board.path, '/board/tech')
})

test('the draft is there from the moment the send starts', async () => {
  await fill()
  press('thread-send')
  assert.deepEqual(drafts(), [['hello', 'first']])
  await until(() => posted.length === 1)
  answer(false)
  await wait(50)
})

test('a send that lands after the dialog closed does not move the page and leaves no draft', async () => {
  await fill()
  await start()
  await close()
  answer(true)
  await wait(100)
  assert.equal(board.path, '/board/tech')
  assert.deepEqual(drafts(), [])
})

test('a send that lands does not close a dialog opened after it', async () => {
  await fill()
  await start()
  await close()
  board.show(true)
  answer(true)
  await wait(100)
  assert.equal(board.shown, true)
  assert.equal(board.path, '/board/tech')
  assert.deepEqual(drafts(), [])
})

for (const autosaved of [false, true]) {
  test(`a thread sent ${autosaved ? 'after' : 'before'} the autosave opens and leaves no draft`, async () => {
    await fill()
    if (autosaved) await until(() => drafts().length === 1)
    await start()
    answer(true)
    await until(() => board.path === '/board/tech/made')
    await wait(700)
    assert.deepEqual(drafts(), [])
    assert.equal(uploads, 1)
  })
}

test('an open draft from before is gone once it is posted', async () => {
  leave()
  saveDraft({ id: 'old', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'old', text: 'words', media: [], at: 1 })
  saveDraft({ id: 'other', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'other', text: 'stays', media: [], at: 2 })
  open()
  const pane = made.findLast((node) => propsOf(node)?.onDoubleClick)
  assert.ok(pane)
  const resume = propsOf(pane)?.onDoubleClick as () => void
  flushSync(resume)
  await pick('one.png')
  await start()
  answer(true)
  await until(() => board.path === '/board/tech/made')
  assert.deepEqual(drafts(), [['other', 'stays']])
})

test('words typed while it sends are kept when the dialog closes before a failure', async () => {
  await fill()
  await start()
  type('thread-text', 'first and more')
  await close()
  answer(false)
  await wait(100)
  assert.deepEqual(drafts(), [['hello', 'first and more']])
})

test('words typed while it sends are the only thing left after it lands', async () => {
  await fill()
  await start()
  type('thread-text', 'first and more')
  await close()
  answer(true)
  await wait(100)
  assert.deepEqual(drafts(), [['', 'first and more']])
  assert.deepEqual(readDrafts()[0]?.media, [])
})

test('coming back to the draft before the answer leaves nothing once it lands', async () => {
  await fill()
  await start()
  await close()
  board.show(true)
  press('thread-resume')
  assert.equal(live('thread-text').value, 'first')
  answer(true)
  await wait(100)
  assert.equal(live('thread-subject').value, '')
  assert.equal(live('thread-text').value, '')
  assert.equal(board.path, '/board/tech')
  leave()
  assert.deepEqual(drafts(), [])
})

test('coming back and typing more keeps the new words once it lands', async () => {
  await fill()
  await start()
  await close()
  board.show(true)
  press('thread-resume')
  type('thread-text', 'first and more')
  await wait(700)
  answer(true)
  await wait(100)
  assert.equal(live('thread-subject').value, '')
  assert.equal(live('thread-text').value, 'first and more')
  leave()
  assert.deepEqual(drafts(), [['', 'first and more']])
})

test('a new thread started from an opened draft keeps that draft', async () => {
  leave()
  saveDraft({ id: 'old', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'old', text: 'words', media: [], at: 1 })
  resumeLater('tech', 'old')
  open()
  press('thread-tab-drafts')
  press('thread-blank')
  await fill()
  await start()
  await close()
  assert.deepEqual(drafts().toSorted(), [['hello', 'first'], ['old', 'words']])
  answer(true)
  await wait(100)
  assert.deepEqual(drafts(), [['old', 'words']])
})

test('coming back to the draft before a failure keeps it', async () => {
  await fill()
  await start()
  await close()
  board.show(true)
  press('thread-resume')
  answer(false)
  await wait(100)
  leave()
  assert.deepEqual(drafts(), [['hello', 'first']])
})

test('the open dialog lists the draft only once the autosave has run', async () => {
  await fill()
  await start()
  await wait(700)
  assert.equal(listed(), 0)
  answer(false)
  await until(() => listed() === 1)
  assert.deepEqual(drafts(), [['hello', 'first']])
})
