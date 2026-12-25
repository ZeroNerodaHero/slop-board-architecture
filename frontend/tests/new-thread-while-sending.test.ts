import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false',
  '/Tooltip.tsx': 'export const Tooltip = ({ children }) => children',
  '/thread-preview.tsx': 'export const ThreadPreview = (props) => { globalThis.preview = props; return null }'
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
await import('./fetch-xhr.ts')

const nothing = () => undefined
const heard = new Map<string, Set<() => void>>()
const hear = (name: string, fn: () => void) => void heard.set(name, (heard.get(name) ?? new Set()).add(fn))
const unhear = (name: string, fn: () => void) => void heard.get(name)?.delete(fn)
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
    dataset: {},
    textContent: '',
    open: false,
    showModal: () => void (node.open = true),
    close: () => {
      if (!node.open) return
      node.open = false
      setTimeout(() => (propsOf(node)?.onClose as (() => void) | undefined)?.(), 0)
    },
    closest: () => null,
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
  addEventListener: hear,
  removeEventListener: unhear,
  document: { ...page, addEventListener: hear, removeEventListener: unhear, documentElement, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})

let said = ''
class FakeRecorder {
  static isTypeSupported = () => true
  state = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable: (e: { data: Blob }) => void = nothing
  onstop: () => void = nothing
  start = () => void (this.state = 'recording')
  stop = () => {
    this.state = 'inactive'
    const data = new Blob([said], { type: this.mimeType })
    setTimeout(() => {
      this.ondataavailable({ data })
      this.onstop()
    }, 5)
  }
}
Object.assign(globalThis, { MediaRecorder: FakeRecorder })
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } })

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement, useLayoutEffect, useState } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { NewThreadDialog } = await import('../src/app/board/compose.tsx')
const { dropDraft, readDrafts, resumeLater, saveDraft, subscribeSent } = await import('../src/app/board/drafts.ts')
const { keptClip, keptFile } = await import('../src/app/board/kept-files.ts')
const { letGoKeys } = await import('../src/app/board/send-key.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const realTimeout = setTimeout
const wait = (ms: number) => new Promise((next) => realTimeout(next, ms))
const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await wait(10)
  assert.ok(done(), 'timed out')
  await wait(30)
}

const board = { shown: false, path: '', show: nothing as (open: boolean) => void }
let leave: () => void = nothing
let uploads = 0
let asked = 0
const posted: Record<string, unknown>[] = []
const keys: (string | null)[] = []
const voices: string[] = []
let answer: (ok: boolean) => void = nothing
let refusal: Record<string, unknown> = { error: 'slow down' }
let holdUpload: Promise<void> | null = null
let uploadStatuses: number[] = []
const reports: string[] = []
Object.assign(globalThis, { __BUILD__: 'test', location: { origin: 'http://localhost', pathname: '/board/tech' } })

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (String(input) === '/api/errors') {
    reports.push(JSON.parse(String(init?.body)).message)
    return reply(null)
  }
  if (!String(input).endsWith('/threads')) {
    if (String(input).includes('/board-images')) asked += 1
    await holdUpload
    const status = uploadStatuses.shift()
    if (status) return new Response('<html></html>', { status })
  }
  if (String(input).includes('/board-audio')) {
    const heard = await new Response(init?.body).text()
    voices.push(heard)
    return reply({ id: `voice-${heard}` })
  }
  if (!String(input).endsWith('/threads')) return reply({ id: `up-${(uploads += 1)}` })
  keys.push(new Headers(init?.headers).get('idempotency-key'))
  posted.push(JSON.parse(String(init?.body)))
  const ok = await new Promise<boolean>((done) => (answer = done))
  return ok ? reply({ thread: { slug: 'made' } }) : reply(refusal, 429)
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
  const before = tiles().length
  change({ target: { files: [new File(['x'], name, { type: 'image/png' })], value: '' } })
  await until(() => tiles().length > before)
}
const saveOther = () => saveDraft({ id: 'other', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'other', text: 'theirs', media: [], at: 1 })
const resume = (id: string) => {
  press('thread-tab-drafts')
  const row = made.findLast((node) => propsOf(node)?.['data-draft'] === id)
  const list = row && (propsOf(row)?.children as { props: { onDoubleClick: () => void } }[])
  assert.ok(list, id)
  flushSync(list[0]!.props.onDoubleClick)
}
const notice = () => {
  const parts = live('thread-notice').children as { props: { children?: string } }[]
  return parts[1]!.props.children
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
  keys.length = 0
  voices.length = 0
  uploads = 0
  asked = 0
  holdUpload = null
  uploadStatuses = []
  reports.length = 0
  refusal = { error: 'slow down' }
  store.set(meAtom, 'ann')
  for (const draft of readDrafts()) dropDraft(draft.id)
  open()
})
afterEach(() => {
  mock.timers.reset()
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
  assert.deepEqual(drafts(), [['', 'and more']])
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
  assert.equal(live('thread-text').value, 'and more')
  leave()
  assert.deepEqual(drafts(), [['', 'and more']])
})

const compose = (on: boolean) => flushSync(() => (live('thread-text')[on ? 'onCompositionStart' : 'onCompositionEnd'] as () => void)())
async function landInAWord() {
  await fill()
  await start()
  await close()
  board.show(true)
  press('thread-resume')
  compose(true)
  type('thread-text', 'first second')
  answer(true)
  await wait(100)
  assert.equal(live('thread-text').value, 'first second')
}

for (const ended of [false, true]) {
  test(`a new thread sent ${ended ? 'in the same moment' : 'before'} a composed word ends posts only the words typed after the landed ones`, async () => {
    await landInAWord()
    await pick('two.png')
    type('thread-subject', 'next')
    if (ended) compose(false)
    await start()
    assert.equal(posted.at(-1)?.text, 'second')
    assert.notEqual(keys[1], keys[0])
    answer(true)
    await until(() => board.path === '/board/tech/made')
    assert.deepEqual(drafts(), [])
  })
}

for (const how of ['the autosave', 'leaving'] as const) {
  test(`${how} in the middle of a composed word saves a new thread without what landed`, async () => {
    await landInAWord()
    type('thread-text', 'first second x')
    if (how === 'leaving') leave()
    else await wait(700)
    assert.deepEqual(drafts(), [['', 'second x']])
    if (how === 'leaving') return
    assert.equal(live('thread-text').value, 'first second x')
    compose(false)
    await wait(30)
    assert.equal(live('thread-text').value, 'second x')
  })
}

test('another draft opened in the middle of a composed word stays whole', async () => {
  await landInAWord()
  saveDraft({ id: 'other', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'other', text: 'first theirs', media: [], at: 1 })
  resume('other')
  compose(false)
  await wait(30)
  assert.equal(live('thread-text').value, 'first theirs')
})

test('a subject changed while the thread sends stays whole', async () => {
  await fill()
  await start()
  type('thread-subject', 'hello there')
  await close()
  answer(true)
  await wait(100)
  assert.deepEqual(drafts(), [['hello there', '']])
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

for (const autosaved of [false, true]) {
  for (const to of ['another draft', 'new blank']) {
    test(`words typed while it sends ${autosaved ? 'after' : 'before'} the autosave are kept when ${to} is opened`, async () => {
      saveOther()
      await fill()
      if (autosaved) await until(() => drafts().length === 2)
      await start()
      type('thread-text', 'first and more')
      if (to === 'new blank') {
        press('thread-tab-drafts')
        press('thread-blank')
      } else resume('other')
      assert.equal(live('thread-text').value, to === 'new blank' ? '' : 'theirs')
      assert.deepEqual(drafts().toSorted(), [['hello', 'first and more'], ['other', 'theirs']])
      answer(false)
      await wait(100)
      assert.deepEqual(drafts().toSorted(), [['hello', 'first and more'], ['other', 'theirs']])
    })
  }
}

test('going back to the draft that is sending shows its newest words', async () => {
  await fill()
  await until(() => drafts().length === 1)
  await start()
  type('thread-text', 'first and more')
  resume(readDrafts()[0]!.id)
  assert.equal(live('thread-text').value, 'first and more')
  answer(false)
  await wait(700)
  assert.deepEqual(drafts(), [['hello', 'first and more']])
})

for (const [name, body, words] of [['a refusal', { error: 'slow down' }, 'slow down'], ['a vpn refusal', { error: 'vpn', code: 'vpn' }, 'turn off vpn to post']] as const) {
  test(`${name} of one draft never shows on another`, async () => {
    refusal = body
    saveOther()
    await fill()
    await start()
    resume('other')
    answer(false)
    await wait(100)
    assert.notEqual(notice(), words)
    assert.equal(live('thread-text').value, 'theirs')
    assert.deepEqual(drafts().toSorted(), [['hello', 'first'], ['other', 'theirs']])
  })

  test(`${name} shows on its own draft, also after a look at another, and goes with it`, async () => {
    refusal = body
    saveOther()
    await fill()
    await until(() => drafts().length === 2)
    const mine = readDrafts().find((draft) => draft.subject === 'hello')!.id
    await start()
    resume('other')
    resume(mine)
    answer(false)
    await wait(100)
    assert.equal(notice(), words)
    resume('other')
    assert.notEqual(notice(), words)
  })
}

test('a stale picture in one draft does not mark the pictures of another', async () => {
  saveDraft({ id: 'sent', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'sent', text: 'words', media: [{ key: 'k1', kind: 'image', name: 'a.png', thumb: null, id: 'i1' }], at: 1 })
  saveDraft({ id: 'other', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'other', text: 'theirs', media: [{ key: 'k2', kind: 'image', name: 'b.png', thumb: null, id: 'i2' }], at: 2 })
  refusal = { error: 'image is gone', code: 'image_missing' }
  resume('sent')
  await start()
  resume('other')
  answer(false)
  await wait(700)
  assert.equal(readDrafts().find((draft) => draft.id === 'other')?.media[0]?.id, 'i2')
  assert.notEqual(notice(), 're-add expired images')
})

test('opening another draft keeps the files of the one that is sending', async () => {
  saveOther()
  await fill()
  await start()
  await pick('two.png')
  resume('other')
  await wait(50)
  const keys = () => readDrafts().find((draft) => draft.subject === 'hello')!.media.map((item) => item.key)
  assert.equal(keys().length, 2)
  assert.ok(keys().every((key) => keptFile(key)))
  answer(false)
  await wait(100)
  assert.ok(keys().every((key) => keptFile(key)))
})

test('a stale picture is sent again from its file while another draft is open', async () => {
  saveOther()
  await fill()
  await until(() => drafts().length === 2 && uploads === 1)
  refusal = { error: 'image is gone', code: 'image_missing' }
  await start()
  resume('other')
  await wait(50)
  answer(false)
  await until(() => posted.length === 2)
  assert.equal(uploads, 2)
  answer(true)
  await until(() => board.path === '/board/tech/made')
  assert.deepEqual(drafts(), [['other', 'theirs']])
})

const words = (id: string) => readDrafts().find((draft) => draft.id === id)?.text
const inAnotherTab = (id: string, text: string) => saveDraft({ ...readDrafts().find((draft) => draft.id === id)!, text })
const shared = () => {
  saveOther()
  saveDraft({ id: 'shared', mode: 'thread', board: 'tech', boardTitle: 'tech', subject: 'shared', text: 'older', media: [], at: 5 })
}

for (const [how, go] of [
  ['leaving the page', () => leave()],
  ['opening another draft', () => resume('other')],
  ['new blank', () => (press('thread-tab-drafts'), press('thread-blank'))],
  ['save draft', () => press('thread-save')]
] as const) {
  test(`${how} with nothing changed keeps the newer copy from another tab`, () => {
    shared()
    resume('shared')
    inAnotherTab('shared', 'newer')
    go()
    assert.equal(words('shared'), 'newer')
    assert.ok(readDrafts().find((draft) => draft.id === 'shared')!.at > 5)
  })
}

test('leaving with a change still saves it over another tab', () => {
  shared()
  resume('shared')
  inAnotherTab('shared', 'newer')
  type('thread-text', 'mine')
  leave()
  assert.equal(words('shared'), 'mine')
})

test('a draft that another tab deleted or posted does not come back from an unchanged box', () => {
  shared()
  resume('shared')
  dropDraft('shared')
  leave()
  assert.equal(words('shared'), undefined)
})

test('save draft brings back a draft that another tab deleted', () => {
  shared()
  resume('shared')
  dropDraft('shared')
  press('thread-save')
  assert.equal(words('shared'), 'older')
})

test('an upload that ends late adds its picture id to the newer copy and nothing else', async () => {
  let end: () => void = nothing
  holdUpload = new Promise((done) => (end = done))
  await fill()
  await until(() => drafts().length === 1)
  const id = readDrafts()[0]!.id
  inAnotherTab(id, 'newer')
  end()
  await wait(800)
  assert.equal(words(id), 'newer')
  assert.equal(readDrafts()[0]!.media[0]!.id, 'up-1')
  leave()
  assert.equal(words(id), 'newer')
})

const hasVoice = () => (globalThis as unknown as { preview: { tiles: { key: string }[] } }).preview.tiles.some((tile) => tile.key === 'voice')
const speak = async (what: string) => {
  said = what
  press('thread-add-more')
  press('thread-voice')
  await until(hasVoice)
}
const record = async (what: string) => {
  await speak(what)
  press('thread-voice-stop')
  await wait(40)
}
const newBlank = () => {
  press('thread-tab-drafts')
  press('thread-blank')
}
const idOf = (subject: string) => readDrafts().find((draft) => draft.subject === subject)!.id
const heardIn = async (id: string) => keptClip(id)?.blob.text()
const withClip = async () => {
  saveOther()
  await record('a')
  await fill()
}

for (const [to, go] of [['another draft', () => resume('other')], ['new blank', newBlank]] as const) {
  test(`a clip stays with its draft when ${to} is opened, and comes back with it`, async () => {
    await withClip()
    go()
    assert.equal(hasVoice(), false)
    resume(idOf('hello'))
    assert.equal(hasVoice(), true)
    await start()
    assert.equal(posted[0]?.audioId, 'voice-a')
    answer(false)
    await wait(50)
  })
}

test('a clip never goes out with another draft', async () => {
  await withClip()
  resume('other')
  await pick('two.png')
  await start()
  assert.equal(posted[0]?.text, 'theirs')
  assert.equal(posted[0]?.audioId, undefined)
  assert.deepEqual(voices, [])
  answer(true)
  await until(() => board.path === '/board/tech/made')
  assert.equal(await heardIn(idOf('hello')), 'a')
})

test('two drafts keep a clip each', async () => {
  await withClip()
  newBlank()
  await record('b')
  await pick('two.png')
  type('thread-subject', 'second')
  resume(idOf('hello'))
  assert.equal(await heardIn(idOf('second')), 'b')
  resume(idOf('second'))
  await start()
  assert.equal(posted[0]?.audioId, 'voice-b')
  answer(false)
  await wait(50)
  assert.equal(await heardIn(idOf('hello')), 'a')
})

test('a clip is still there after the box closes and opens again', async () => {
  await withClip()
  board.show(false)
  board.show(true)
  assert.equal(hasVoice(), false)
  resume(idOf('hello'))
  assert.equal(hasVoice(), true)
})

test('a recording that still runs is kept with its own draft', async () => {
  saveOther()
  await fill()
  await speak('a')
  resume('other')
  assert.equal(hasVoice(), false)
  await wait(40)
  assert.equal(hasVoice(), false)
  assert.equal(await heardIn(idOf('hello')), 'a')
  assert.equal(notice(), undefined)
})

test('a removed clip does not come back', async () => {
  await withClip()
  resume('other')
  resume(idOf('hello'))
  press('thread-clear-media')
  resume('other')
  resume(idOf('hello'))
  assert.equal(hasVoice(), false)
})

test('a clip is let go when its draft is deleted', async () => {
  await withClip()
  resume('other')
  const id = idOf('hello')
  assert.equal(await heardIn(id), 'a')
  dropDraft(id)
  await wait(10)
  assert.equal(keptClip(id), undefined)
})

for (const where of ['its own box', 'another draft open', 'a closed box', 'a box opened again on it'] as const) {
  test(`a clip is let go when its draft is posted, with ${where}`, async () => {
    await withClip()
    await until(() => drafts().length === 2)
    const id = idOf('hello')
    await start()
    type('thread-text', 'first and more')
    if (where === 'another draft open') resume('other')
    if (where === 'a closed box' || where === 'a box opened again on it') await close()
    if (where === 'a box opened again on it') {
      board.show(true)
      resume(id)
      assert.equal(hasVoice(), true)
    }
    answer(true)
    await wait(100)
    if (where === 'a box opened again on it') assert.equal(hasVoice(), false)
    assert.equal(posted[0]?.audioId, 'voice-a')
    assert.equal(words(id), 'and more')
    assert.equal(keptClip(id), undefined)
    leave()
    assert.equal(keptClip(id), undefined)
  })
}

test('a clip survives a send that fails after the box closed or switched', async () => {
  for (const go of [close, async () => resume('other')]) {
    await withClip()
    await start()
    const id = idOf('hello')
    await go()
    answer(false)
    await wait(100)
    assert.equal(await heardIn(id), 'a')
    leave()
    dropDraft(id)
    made.length = 0
    open()
  }
})

test('a clip in a box with nothing else waits for the next blank box and stays out of drafts', async () => {
  saveOther()
  await record('a')
  newBlank()
  assert.equal(hasVoice(), true)
  resume('other')
  assert.equal(hasVoice(), false)
  assert.deepEqual(drafts(), [['other', 'theirs']])
  newBlank()
  assert.equal(hasVoice(), true)
})

test('going back to the open draft leaves a running recording alone', async () => {
  await fill()
  await until(() => drafts().length === 1)
  await speak('a')
  resume(idOf('hello'))
  assert.equal(hasVoice(), true)
  press('thread-voice-stop')
  await wait(40)
  assert.equal(hasVoice(), true)
})

for (const [what, letGo] of [['left alone', null], ['emptied', ''], ['changed', 'first and more']] as const) {
  test(`a thread sent again after its words were ${what} ${letGo === null ? 'keeps its key' : 'gets a new key'}`, async () => {
    await fill()
    await start()
    answer(false)
    await until(() => live('thread-send')['aria-busy'] !== true)
    if (letGo !== null) {
      type('thread-text', letGo)
      type('thread-text', 'first')
    }
    await start()
    answer(true)
    await until(() => board.path === '/board/tech/made')
    assert.match(keys[0] ?? '', /^[0-9a-f-]{36}$/)
    assert.equal(keys[1] === keys[0], letGo === null)
  })
}

function reloadPage(id: string) {
  leave()
  letGoKeys(id)
  open()
  resume(id)
}

for (const autosaved of [false, true]) {
  test(`a thread sent ${autosaved ? 'after' : 'before'} the autosave keeps its key over a page reload`, async () => {
    await fill()
    if (autosaved) await until(() => drafts().length === 1)
    await start()
    reloadPage(idOf('hello'))
    assert.equal(live('thread-text').value, 'first')
    await start()
    assert.ok(keys[0])
    assert.equal(keys[1], keys[0])
    answer(true)
    await until(() => board.path === '/board/tech/made')
    assert.deepEqual(drafts(), [])
  })
}

test('a thread emptied and typed again after a lost answer gets a new key over a page reload', async () => {
  await fill()
  await until(() => drafts().length === 1)
  await start()
  answer(false)
  await until(() => live('thread-send')['aria-busy'] !== true)
  type('thread-text', '')
  type('thread-text', 'first')
  reloadPage(idOf('hello'))
  await start()
  assert.notEqual(keys[1], keys[0])
  answer(true)
  await until(() => board.path === '/board/tech/made')
})

test('a thread sent signed out remembers its upload but still asks for the picture again', async () => {
  store.set(meAtom, null)
  await fill()
  await start()
  const picture = readDrafts()[0]?.media[0]
  assert.equal(picture?.id, null)
  assert.match(picture?.sent?.id ?? '', /^up-/)
  assert.match(picture?.sent?.print ?? '', /^[0-9a-f]{64}$/)
  answer(false)
  await wait(50)
})

test('a thread keeps its key when another draft is opened while it sends', async () => {
  saveOther()
  await fill()
  await start()
  const id = idOf('hello')
  resume('other')
  answer(false)
  await wait(700)
  reloadPage(id)
  await start()
  assert.equal(keys[1], keys[0])
  resume('other')
  answer(false)
  await wait(50)
  assert.equal(readDrafts().find((draft) => draft.id === 'other')?.sendKey, undefined)
})

const pass = async (seconds: number) => {
  for (let i = 0; i < seconds; i += 1) mock.timers.tick(1000)
  await wait(30)
}
const tiles = () => (globalThis as unknown as { preview: { tiles: { key: string }[] } }).preview.tiles
const sending = () => live('thread-send').disabled
const passUntil = (done: () => boolean) =>
  until(() => {
    if (!done()) mock.timers.tick(10)
    return done()
  })
async function hang(autosaved = false) {
  let land: () => void = nothing
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  holdUpload = new Promise((done) => (land = done))
  await fill()
  if (autosaved) await passUntil(() => asked === 1)
  assert.equal(asked, autosaved ? 1 : 0)
  press('thread-send')
  await until(() => asked > 0)
  assert.equal(asked, 1)
  assert.equal(sending(), true)
  return async () => {
    holdUpload = null
    land()
    await wait(30)
  }
}

for (const autosaved of [false, true]) {
  test(`a picture that never gets an answer lets the thread be sent again, ${autosaved ? 'after' : 'before'} the autosave`, async () => {
    const landLate = await hang(autosaved)
    await pass(125)
    assert.equal(sending(), true)
    await pass(60)
    await until(() => !sending())
    assert.equal(notice(), 'could not reach the server')
    type('thread-text', 'first and more')
    await pass(5)
    assert.equal(asked, 1)
    await landLate()
    assert.equal(readDrafts()[0]!.media[0]!.id, null)
    assert.equal(tiles().length, 1)
    assert.deepEqual(posted, [])
    await start()
    assert.equal(asked, 2)
    assert.deepEqual(posted[0]?.imageIds, ['up-2'])
    answer(true)
    await until(() => board.path === '/board/tech/made')
    assert.deepEqual(drafts(), [])
  })
}

test('a picture answered after 125 seconds goes out with its thread', async () => {
  const landLate = await hang()
  await pass(125)
  await landLate()
  await until(() => posted.length === 1)
  assert.deepEqual(posted[0]?.imageIds, ['up-1'])
  answer(true)
  await wait(50)
  assert.equal(asked, 1)
})

test('a picture taken out while it hangs does not come back', async () => {
  const landLate = await hang(true)
  const remove = made.findLast((node) => String(propsOf(node)?.['aria-label']).startsWith('remove'))
  const onClick = remove && propsOf(remove)?.onClick
  assert.ok(typeof onClick === 'function')
  flushSync(() => onClick())
  await pass(185)
  await landLate()
  await passUntil(() => !sending() && readDrafts()[0]!.media.length === 0)
  assert.deepEqual(tiles(), [])
  assert.deepEqual([asked, posted.length], [1, 0])
})

test('a form closed while its picture hangs keeps the draft and sends nothing by itself', async () => {
  const landLate = await hang(true)
  press('new-thread-close')
  await passUntil(() => !board.shown)
  await pass(185)
  await landLate()
  assert.deepEqual(drafts(), [['hello', 'first']])
  assert.equal(readDrafts()[0]!.media[0]!.id, null)
  assert.deepEqual([asked, posted.length, board.path], [1, 0, '/board/tech'])
  board.show(true)
  press('thread-resume')
  await start()
  assert.deepEqual(posted[0]?.imageIds, ['up-2'])
  answer(false)
  await wait(30)
})

test('a form opened again while its picture hangs waits for the same upload', async () => {
  const landLate = await hang(true)
  press('new-thread-close')
  await passUntil(() => !board.shown)
  await pass(100)
  board.show(true)
  press('thread-resume')
  press('thread-send')
  await wait(30)
  assert.equal(sending(), true)
  await pass(85)
  await until(() => !sending())
  await landLate()
  assert.deepEqual([asked, posted.length], [1, 0])
})

test('a picture that hangs over a change of account is never posted by the next one', async () => {
  const landLate = await hang()
  store.set(meAtom, null)
  await pass(1)
  store.set(meAtom, 'bob')
  await pass(185)
  await landLate()
  await pass(5)
  assert.deepEqual([asked, posted.length], [1, 0])
})

test('a picture cloudflare gives up on goes up once and again only when send is pressed', async () => {
  uploadStatuses = [524]
  const answered = await hang(true)
  await pass(125)
  await answered()
  await until(() => !sending())
  assert.equal(asked, 1)
  assert.equal(notice(), 'could not reach the server')
  assert.deepEqual(reports, ['POST /api/board-images: http 524'])
  type('thread-text', 'first and more')
  await pass(5)
  assert.equal(readDrafts()[0]!.text, 'first and more')
  assert.equal(asked, 1)
  assert.deepEqual(posted, [])
  await start()
  assert.equal(asked, 2)
  assert.deepEqual(posted[0]?.imageIds, ['up-1'])
  answer(false)
  await wait(30)
})

test('the autosave after a picture cloudflare gave up on does not send it again', async () => {
  uploadStatuses = [524]
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  await fill()
  await passUntil(() => asked === 1 && uploadStatuses.length === 0)
  assert.equal(asked, 1)
  type('thread-text', 'first and more')
  await pass(5)
  assert.equal(readDrafts()[0]!.text, 'first and more')
  assert.equal(asked, 1)
})

for (const status of [429, 503, 504, 520, 522, 523]) {
  test(`a waiting send still sends a picture again after a ${status}`, async () => {
    uploadStatuses = [status]
    const answered = await hang(true)
    await answered()
    await until(() => posted.length === 1)
    assert.equal(asked, 2)
    assert.deepEqual(posted[0]?.imageIds, ['up-1'])
    answer(false)
    await wait(30)
  })
}

const tell = (name: string) => [...(heard.get(name) ?? [])].forEach((fn) => fn())
const seen = (state: 'visible' | 'hidden') => {
  Object.assign(document, { visibilityState: state })
  tell('visibilitychange')
}
const goes = {
  'the page goes away': () => tell('pagehide'),
  'the page is hidden': () => {
    seen('hidden')
    Object.assign(document, { visibilityState: 'visible' })
  }
}
const ways = Object.entries(goes)

for (const [what, go] of ways) {
  test(`the last words typed in a new thread are a draft the moment ${what}`, () => {
    type('thread-subject', 'hello')
    type('thread-text', 'some long words')
    assert.deepEqual(drafts(), [])
    go()
    assert.deepEqual(drafts(), [['hello', 'some long words']])
  })

  test(`nothing on screen changes when ${what} while a new thread sends`, async () => {
    await fill()
    await start()
    const before = listed()
    go()
    await wait(30)
    assert.equal(listed(), before)
    assert.deepEqual(drafts(), [['hello', 'first']])
    answer(true)
    await until(() => board.path === '/board/tech/made')
    go()
    assert.deepEqual(drafts(), [])
  })

  test(`words typed on while a new thread sends are kept when ${what}, without the sent ones once it lands`, async () => {
    await fill()
    await start()
    type('thread-text', 'first and more')
    go()
    assert.deepEqual(drafts(), [['hello', 'first and more']])
    const off = subscribeSent(go)
    answer(true)
    await until(() => board.path === '/board/tech/made')
    off()
    go()
    assert.deepEqual(drafts(), [['', 'and more']])
  })

  test(`a second box of a thread that lands lets go of the sent words when ${what} right then`, async () => {
    await fill()
    await start()
    const id = readDrafts()[0]!.id
    await close()
    board.show(true)
    resume(id)
    type('thread-text', 'first and more')
    const off = subscribeSent(go)
    answer(true)
    await wait(50)
    off()
    assert.deepEqual(drafts(), [['', 'and more']])
  })
}

test('pressing a picture makes it the primary one, and no star is drawn', async () => {
  for (const name of ['one.png', 'two.png']) await pick(name)
  const tiles = () => {
    const shown = new Map<unknown, string>()
    for (const node of made) {
      const props = propsOf(node)
      if (String(props?.id).startsWith('thread-primary-')) shown.set(props?.id, String(props?.['aria-label']))
    }
    return shown
  }
  const [first, second] = [...tiles().keys()].map(String)
  assert.ok(first && second)
  assert.deepEqual([...tiles().values()], ['image 1, primary', 'image 2, make primary'])
  assert.equal(live(second).type, 'button')
  press(second)
  assert.equal(tiles().get(second), 'image 1, primary')
  assert.equal(tiles().get(first), 'image 2, make primary')
  assert.equal(made.some((node) => /star/.test(String(propsOf(node)?.id)) || propsOf(node)?.['data-star'] !== undefined), false)
})
