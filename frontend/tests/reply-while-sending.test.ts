import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactElement, ReactNode } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/ComposerSlot.tsx': 'export function ComposerSlot(props) { globalThis.composer = props; return null }',
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false'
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
type FakeNode = Record<string, unknown>
const page: FakeNode = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const made: FakeNode[] = []
const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Record<string, unknown> | undefined
const nodeOf = (name: string): FakeNode => {
  const node: FakeNode = {
    scrollIntoView: nothing,
    focus: nothing,
    querySelectorAll: () => [],
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: {},
    textContent: '',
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
const documentElement = { ...nodeOf('html'), dataset: {}, classList: { toggle: nothing, add: nothing, remove: nothing } }
Object.assign(globalThis, {
  window: globalThis,
  HTMLIFrameElement: class {},
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  Image: class {
    onerror = nothing
    set src(_: string) {
      queueMicrotask(() => this.onerror())
    }
  },
  addEventListener: hear,
  removeEventListener: unhear,
  document: { ...page, addEventListener: hear, removeEventListener: unhear, documentElement, createElement: nodeOf, querySelector: () => null, getElementById: () => null, visibilityState: 'visible' }
})

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { ReplyComposer } = await import('../src/app/board/compose.tsx')
const { clearStrandedNotice, readPostAs, strandedNotice, writePostAs } = await import('../src/app/board/post-as.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { dropDraft, findDraft, replyDraftId, saveDraft, subscribeSent, updateDraft } = await import('../src/app/board/drafts.ts')
const { forgetUploads } = await import('../src/app/board/upload-once.ts')
const { letGoKeys } = await import('../src/app/board/send-key.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

interface Probe {
  flash: { words: string } | null
  field: (slot: object) => ReactElement<{ value: string; onChange: (e: unknown) => void; ref: { current: unknown }; onCompositionStart?: () => void; onCompositionEnd?: () => void }>
  send: ReactElement<{ children: ReactElement<{ disabled: boolean; onClick: () => void }> }>
  lead: ReactElement<{ onChange: (e: unknown) => void }>
  attach: ReactElement<{ children: [ReactNode, ReactElement<{ images: { pictures: { key: string; file: File }[]; onRemovePicture: (key: string) => void } }>] }>
}
const probe = () => (globalThis as unknown as { composer: Probe }).composer
const box = () => probe().field({}).props
const type = (value: string) => flushSync(() => box().onChange({ target: { value } }))
const send = () => flushSync(() => probe().send.props.children.props.onClick())
const words = () => probe().flash?.words ?? null
const canSend = () => !probe().send.props.children.props.disabled
const pictures = () => probe().attach.props.children[1].props.images.pictures.map((item) => item.file.name)
const pick = async (name: string) => {
  probe().lead.props.onChange({ target: { files: [new File(['x'], name, { type: 'image/png' })], value: '' } })
  await until(() => pictures().includes(name))
}
const realTimeout = setTimeout
const rest = () => new Promise((next) => realTimeout(next, 30))
const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await new Promise((next) => realTimeout(next, 10))
  assert.ok(done(), 'timed out')
  await rest()
}

const DRAFT = replyDraftId('tech', 'hi')
const keys: (string | null)[] = []
const posted: Record<string, unknown>[] = []
let answer: (ok: boolean) => void = nothing
let leave: () => void = nothing
let sent = 0
let asked = 0
let holdUpload: Promise<void> | null = null
let uploadStatuses: number[] = []
let cuts = 0
let holdAgain: Promise<void> | null = null
let stopped = 0
let take: () => Promise<string | undefined> = async () => undefined
const fileTokens: (string | null)[] = []
let names: { began: string[]; cut: string[]; held: Map<string, Promise<void>> } | null = null
Object.assign(globalThis, { __BUILD__: 'test', location: { origin: 'http://localhost', pathname: '/board/tech/hi' } })
let reload: () => Promise<unknown> = async () => null
let meAnswer: ((signal: AbortSignal | null | undefined) => Promise<Response>) | null = null

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (String(input) === '/api/me' && meAnswer) return meAnswer(init?.signal)
  if (names && String(input).includes('/board-images')) {
    const { name } = init!.body as unknown as File
    const { began, cut, held } = names
    began.push(name)
    init?.signal?.addEventListener('abort', () => cut.push(name))
    await held.get(name)
    return reply({ id: name })
  }
  if (!String(input).endsWith('/posts')) {
    if (String(input).includes('/board-images')) asked += 1
    if (String(input).includes('/board-files')) {
      fileTokens.push(new Headers(init?.headers).get('x-turnstile-token'))
      init?.signal?.addEventListener('abort', () => (stopped += 1))
      if (cuts > 0) {
        cuts -= 1
        await holdUpload
        return new Response(' ', { headers: { 'x-late': '1' } })
      }
      await holdAgain
      return reply({ id: `file-${fileTokens.length}` })
    }
    await holdUpload
    const status = String(input).includes('/board-images') ? uploadStatuses.shift() : undefined
    if (status) return new Response('<html></html>', { status })
    return reply({ id: `up-${posted.length}` })
  }
  posted.push(JSON.parse(String(init?.body)))
  keys.push(new Headers(init?.headers).get('idempotency-key'))
  const ok = await new Promise<boolean>((done) => (answer = done))
  return ok ? reply({ post: { id: posted.length, text: '', images: [] } }) : reply({ error: 'slow down' }, 429)
}) as typeof fetch

let replyTo: number | null = null
let quoteAt: { id: number; n: number } | null = null
let render: () => void = nothing

function open() {
  const root = createRoot(nodeOf('div') as unknown as Element)
  const composer = () => createElement(ReplyComposer, {
    quoteAt,
    board: 'tech',
    slug: 'hi',
    title: 'hi',
    reply: replyTo === null ? null : { id: replyTo, name: 'bob', text: 'hey', images: 0, file: false, audio: false },
    take: () => take(),
    trayBelow: false,
    onTray: nothing,
    onClearReply: nothing,
    onSent: () => {
      sent += 1
      return reload()
    }
  })
  render = () => flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, composer()))))
  render()
  leave = () => {
    leave = nothing
    flushSync(() => root.unmount())
  }
}

async function press() {
  const before = posted.length
  send()
  await until(() => posted.length === before + 1)
}

async function arrive() {
  const before = sent
  answer(true)
  await until(() => sent === before + 1)
}

async function sendAndLeave(during = nothing) {
  type('first')
  await until(() => findDraft(DRAFT)?.text === 'first')
  await press()
  during()
  leave()
}

async function land(ok = true) {
  answer(ok)
  await rest()
  await rest()
}

function reopen() {
  leave()
  open()
}

function reloadPage() {
  leave()
  letGoKeys(DRAFT)
  open()
}

beforeEach(() => {
  replyTo = null
  quoteAt = null
  posted.length = 0
  keys.length = 0
  reload = async () => null
  meAnswer = null
  asked = 0
  holdUpload = null
  uploadStatuses = []
  cuts = 0
  holdAgain = null
  stopped = 0
  take = async () => undefined
  fileTokens.length = 0
  names = null
  made.length = 0
  clearStrandedNotice()
  dropDraft(DRAFT)
  open()
})
afterEach(() => {
  mock.timers.reset()
  leave()
  dropDraft(DRAFT)
  queryClient.clear()
  store.set(meAtom, null)
})

test('a sent reply empties the box and drops its draft', async () => {
  type('first')
  await until(() => findDraft(DRAFT)?.text === 'first')
  await press()
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('text typed while a reply is sending stays, with its draft', async () => {
  type('first')
  await press()
  type('second')
  await arrive()
  assert.equal(posted[0]?.text, 'first')
  assert.equal(box().value, 'second')
  await until(() => findDraft(DRAFT)?.text === 'second')
})

test('typing on while the words send leaves only the new words, and only they go out next', async () => {
  type('first')
  await until(() => findDraft(DRAFT)?.text === 'first')
  await press()
  type('first and more')
  await arrive()
  assert.equal(box().value, 'and more')
  await until(() => findDraft(DRAFT)?.text === 'and more')
  await press()
  await arrive()
  assert.deepEqual(posted.map((item) => item.text), ['first', 'and more'])
  assert.notEqual(keys[1], keys[0])
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('the sent words typed once more right after them are taken out once', async () => {
  type('lol')
  await press()
  type('lol lol lol')
  await arrive()
  assert.equal(box().value, 'lol lol')
  await until(() => findDraft(DRAFT)?.text === 'lol lol')
})

test('sent words that are cleared and typed again as a new comment all stay', async () => {
  type('ok')
  await press()
  type('')
  type('ok so')
  await arrive()
  assert.equal(box().value, 'ok so')
  await until(() => findDraft(DRAFT)?.text === 'ok so')
})

test('typing on while a send fails keeps every word', async () => {
  type('first')
  await press()
  type('first and more')
  answer(false)
  await until(canSend)
  assert.equal(box().value, 'first and more')
  await until(() => findDraft(DRAFT)?.text === 'first and more')
})

test('typing on and leaving before the reply lands leaves a draft of the new words', async () => {
  await sendAndLeave(() => type('first and more'))
  await land()
  assert.equal(findDraft(DRAFT)?.text, 'and more')
  open()
  assert.equal(box().value, 'and more')
})

test('a draft typed on in another tab keeps every word', async () => {
  type('first')
  await until(() => findDraft(DRAFT)?.text === 'first')
  await press()
  updateDraft({ ...findDraft(DRAFT)!, text: 'first and more' })
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT)?.text, 'first and more')
})

test('an older reply landing leaves the longer words of the one still sending', async () => {
  await sendAndLeave()
  const old = answer
  open()
  type('first and more')
  await press()
  old(true)
  await rest()
  assert.equal(box().value, 'first and more')
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('one reply sent twice under one key takes its words out once', async () => {
  await sendAndLeave()
  const old = answer
  open()
  await press()
  assert.equal(keys[1], keys[0])
  type('first first again')
  old(true)
  await rest()
  assert.equal(box().value, 'first again')
  await arrive()
  assert.equal(box().value, 'first again')
  await until(() => findDraft(DRAFT)?.text === 'first again')
})

test('the box stays as it is in the middle of a composed word and lets go of the sent words after it', async () => {
  type('first')
  await press()
  box().onCompositionStart?.()
  type('first に')
  await arrive()
  assert.equal(box().value, 'first に')
  type('first にほ')
  assert.equal(box().value, 'first にほ')
  box().onCompositionEnd?.()
  await rest()
  assert.equal(box().value, 'にほ')
  await until(() => findDraft(DRAFT)?.text === 'にほ')
})

async function landInAWord(typed: string, sentWords = 'first') {
  type(sentWords)
  await press()
  box().onCompositionStart?.()
  type(typed)
  await arrive()
  assert.equal(box().value, typed)
}

test('a send in the middle of a composed word posts only the words typed after the landed ones', async () => {
  await landInAWord('first second')
  await press()
  assert.equal(posted.at(-1)?.text, 'second')
  assert.equal(box().value, 'first second')
  box().onCompositionEnd?.()
  await rest()
  assert.equal(box().value, 'second')
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('a send in the same moment a composed word ends posts only the words typed after the landed ones', async () => {
  await landInAWord('first second')
  box().onCompositionEnd?.()
  await press()
  assert.equal(posted.at(-1)?.text, 'second')
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('two sends that land in one composed word leave only the words typed after both', async () => {
  await landInAWord('first second')
  await press()
  type('first second third')
  await arrive()
  assert.equal(box().value, 'first second third')
  await until(() => findDraft(DRAFT)?.text === 'third')
  await press()
  assert.deepEqual(posted.map((item) => item.text), ['first', 'second', 'third'])
  assert.equal(new Set(keys).size, 3)
  await arrive()
  box().onCompositionEnd?.()
  await rest()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('a second send that fails in the middle of a composed word keeps its words and its key', async () => {
  await landInAWord('first second')
  await press()
  answer(false)
  await until(canSend)
  box().onCompositionEnd?.()
  await rest()
  assert.equal(box().value, 'second')
  assert.equal(findDraft(DRAFT)?.text, 'second')
  await press()
  assert.equal(posted.at(-1)?.text, 'second')
  assert.equal(keys[2], keys[1])
  await arrive()
})

test('leaving in the middle of a composed word saves only the words typed after the landed ones', async () => {
  await landInAWord('first second')
  type('first second x')
  reopen()
  await rest()
  assert.equal(box().value, 'second x')
})

test('the autosave in the middle of a composed word saves only the words typed after the landed ones', async () => {
  await landInAWord('first second')
  type('first second x')
  await new Promise((next) => setTimeout(next, 700))
  assert.equal(findDraft(DRAFT)?.text, 'second x')
  assert.equal(box().value, 'first second x')
})

test('with only the landed words in the box of a composed word there is nothing to send or save', async () => {
  await landInAWord('first')
  assert.equal(canSend(), false)
  send()
  await new Promise((next) => setTimeout(next, 700))
  assert.equal(posted.length, 1)
  assert.equal(findDraft(DRAFT), null)
  box().onCompositionEnd?.()
  await rest()
  assert.equal(box().value, '')
})

for (const [what, steps, left] of [
  ['changed', ['firs', 'firs second'], 'firs second'],
  ['cleared and typed again', ['', 'first again'], 'first again'],
  ['cleared and typed again alone', ['', 'first'], 'first']
] as const) {
  test(`landed words ${what} in the middle of a composed word all stay`, async () => {
    await landInAWord('first')
    for (const step of steps) type(step)
    await until(() => findDraft(DRAFT)?.text === left)
    box().onCompositionEnd?.()
    await rest()
    assert.equal(box().value, left)
    await press()
    assert.equal(posted.at(-1)?.text, left)
    await arrive()
  })
}

test('words typed again before the answer stay whole in the middle of a composed word', async () => {
  type('ok')
  await press()
  type('')
  box().onCompositionStart?.()
  type('ok so')
  await arrive()
  type('ok')
  await until(() => findDraft(DRAFT)?.text === 'ok')
  box().onCompositionEnd?.()
  await rest()
  assert.equal(box().value, 'ok')
})

test('a quote put in front in the middle of a composed word keeps the new words and not the landed ones', async () => {
  await landInAWord('first second')
  quoteAt = { id: 7, n: 1 }
  render()
  await until(() => findDraft(DRAFT)?.text === '>>7\nsecond')
  box().onCompositionEnd?.()
  await rest()
  assert.equal(box().value, '>>7\nsecond')
})

test('the caret stays at the same words when the sent ones go', async () => {
  const at: number[][] = []
  const page = { activeElement: null as unknown }
  const el = { ownerDocument: page, selectionStart: 9, selectionEnd: 12, get value() { return box().value }, setSelectionRange: (...range: number[]) => at.push(range), focus: nothing, scrollIntoView: nothing }
  page.activeElement = el
  type('first')
  box().ref.current = el
  await press()
  type('first and more')
  await arrive()
  assert.equal(box().value, 'and more')
  assert.deepEqual(at, [[3, 6]])
  type('and more!')
  assert.equal(at.length, 1)
  page.activeElement = null
  box().ref.current = null
})

test('a picture added while a reply is sending stays and the sent one goes', async () => {
  await pick('one.png')
  type('first')
  await press()
  await pick('two.png')
  await arrive()
  assert.equal(box().value, '')
  assert.deepEqual(pictures(), ['two.png'])
  await until(() => findDraft(DRAFT)?.media.length === 1)
  assert.equal(findDraft(DRAFT)?.media[0]?.name, 'two.png')
})

test('text typed while a reply is sending is a draft after leaving the thread', async () => {
  type('first')
  await until(() => findDraft(DRAFT)?.text === 'first')
  await press()
  type('second')
  leave()
  answer(true)
  await until(() => findDraft(DRAFT)?.text !== 'first')
  assert.equal(findDraft(DRAFT)?.text, 'second')
  open()
  assert.equal(box().value, 'second')
})

test('leaving with nothing new typed leaves no draft', async () => {
  type('first')
  await until(() => findDraft(DRAFT)?.text === 'first')
  await press()
  leave()
  answer(true)
  await until(() => findDraft(DRAFT) === null)
})

test('text typed while a send fails stays, with its draft', async () => {
  type('first')
  await press()
  type('second')
  answer(false)
  await until(canSend)
  assert.equal(box().value, 'second')
  await until(() => findDraft(DRAFT)?.text === 'second')
})

test('a box opened while the reply sends lets go of it once it lands', async () => {
  await sendAndLeave()
  open()
  assert.equal(box().value, 'first')
  await land()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
  reopen()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('a sent picture leaves the box opened while it was sending, a new one stays', async () => {
  await pick('one.png')
  await sendAndLeave()
  open()
  assert.deepEqual(pictures(), ['one.png'])
  await pick('two.png')
  await land()
  assert.equal(box().value, '')
  assert.deepEqual(pictures(), ['two.png'])
  reopen()
  assert.deepEqual(pictures(), ['two.png'])
})

test('new words typed on in the box opened while the reply sends stay', async () => {
  await sendAndLeave()
  open()
  type('first and more')
  await land()
  assert.equal(box().value, 'and more')
  reopen()
  assert.equal(box().value, 'and more')
})

test('text typed before leaving is in the box on return and stays when the reply lands', async () => {
  await sendAndLeave(() => type('second'))
  open()
  assert.equal(box().value, 'second')
  await land()
  assert.equal(box().value, 'second')
  reopen()
  assert.equal(box().value, 'second')
})

test('a reply that lands late never replaces a newer draft', async () => {
  await sendAndLeave(() => type('second'))
  open()
  type('third')
  await until(() => findDraft(DRAFT)?.text === 'third')
  await land()
  assert.equal(findDraft(DRAFT)?.text, 'third')
  reopen()
  assert.equal(box().value, 'third')
})

test('text typed before leaving comes back when the send fails', async () => {
  type('first')
  await press()
  type('second')
  leave()
  await land(false)
  assert.equal(strandedNotice()?.kept, true)
  open()
  assert.equal(box().value, 'second')
})

test('a failed send never replaces what was typed after coming back', async () => {
  await sendAndLeave()
  open()
  type('third')
  await land(false)
  assert.equal(box().value, 'third')
  reopen()
  assert.equal(box().value, 'third')
})

test('a picture added before leaving comes back when the send fails', async () => {
  await pick('one.png')
  type('first')
  await press()
  await pick('two.png')
  leave()
  await land(false)
  open()
  assert.equal(box().value, 'first')
  assert.deepEqual(pictures(), ['one.png', 'two.png'])
})

test('pressing send again after coming back uses the same key and ends empty', async () => {
  await sendAndLeave()
  const old = answer
  open()
  await press()
  assert.ok(keys[0])
  assert.equal(keys[1], keys[0])
  old(true)
  await rest()
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('an older reply landing leaves the draft of the one still sending', async () => {
  await sendAndLeave(() => type('second'))
  const old = answer
  open()
  await press()
  old(true)
  await rest()
  assert.equal(box().value, 'second')
  assert.equal(findDraft(DRAFT)?.text, 'second')
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

const never = () => new Promise<never>(nothing)

test('a saved reply frees the box while the thread still reloads', async () => {
  reload = never
  type('first')
  await press()
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
  type('second')
  assert.ok(canSend())
  await press()
  await arrive()
  assert.deepEqual(posted.map((item) => item.text), ['first', 'second'])
  assert.notEqual(keys[1], keys[0])
  assert.equal(box().value, '')
})

test('a reload that fails after the reply was saved still says so', async () => {
  let fails: (err: Error) => void = nothing
  reload = () => new Promise((done) => (fails = done))
  type('first')
  await press()
  await arrive()
  assert.equal(words(), null)
  fails(new TypeError('Failed to fetch'))
  await rest()
  assert.equal(words(), 'could not reach the server')
  assert.equal(box().value, '')
})

test('an older reload that fails says nothing about the reply now sending', async () => {
  let fails: (err: Error) => void = nothing
  reload = () => new Promise((done) => (fails = done))
  type('first')
  await press()
  await arrive()
  const old = fails
  reload = async () => null
  type('second')
  await press()
  old(new TypeError('Failed to fetch'))
  await rest()
  assert.equal(words(), null)
  await arrive()
  assert.equal(words(), null)
})

test('an account check that never answers ends in the lost connection error and guesses nothing', async () => {
  const realTimeout = AbortSignal.timeout
  const limits: number[] = []
  AbortSignal.timeout = (ms) => {
    limits.push(ms)
    return realTimeout.call(AbortSignal, 40)
  }
  let asked = 0
  meAnswer = (signal) => {
    asked += 1
    return new Promise((_, stop) => signal?.addEventListener('abort', () => stop(signal.reason)))
  }
  store.set(meAtom, 'ann')
  writePostAs('tech', true)
  try {
    type('first')
    send()
    await until(() => asked === 1)
    await until(() => words() !== null)
    assert.equal(words(), 'could not reach the server')
    assert.deepEqual(limits, [30_000])
    assert.equal(posted.length, 0)
    assert.equal(box().value, 'first')
    assert.equal(store.get(meAtom), 'ann')
    assert.equal(readPostAs('tech'), true)
    assert.equal(asked, 1)
    meAnswer = async () => new Response(JSON.stringify({ id: '1', name: 'ann', renamed_at: null }))
    await press()
    assert.equal(posted[0]?.asName, 'ann')
    await arrive()
    assert.equal(box().value, '')
  } finally {
    AbortSignal.timeout = realTimeout
    writePostAs('tech', false)
    store.set(meAtom, null)
  }
})

for (const [what, who] of [['signing out', null], ['switching account', 'bob']] as const) {
  test(`${what} while the account check hangs sends nothing and stays as it is`, async () => {
    const realTimeout = AbortSignal.timeout
    AbortSignal.timeout = () => realTimeout.call(AbortSignal, 120)
    let asked = 0
    meAnswer = (signal) => {
      asked += 1
      return new Promise((_, stop) => signal?.addEventListener('abort', () => stop(signal.reason)))
    }
    store.set(meAtom, 'ann')
    writePostAs('tech', true)
    try {
      type('first')
      send()
      await until(() => asked === 1)
      store.set(meAtom, who)
      await until(() => words() !== null)
      assert.equal(words(), 'could not reach the server')
      assert.equal(posted.length, 0)
      assert.equal(box().value, 'first')
      assert.equal(store.get(meAtom), who)
    } finally {
      AbortSignal.timeout = realTimeout
      writePostAs('tech', false)
      store.set(meAtom, null)
    }
  })
}

test('leaving a reply box with nothing changed keeps the newer copy from another tab', async () => {
  type('older')
  await until(() => findDraft(DRAFT)?.text === 'older')
  saveDraft({ ...findDraft(DRAFT)!, text: 'newer' })
  leave()
  assert.equal(findDraft(DRAFT)?.text, 'newer')
})

test('leaving an emptied reply box keeps what another tab wrote since', async () => {
  type('older')
  await until(() => findDraft(DRAFT)?.text === 'older')
  const saved = findDraft(DRAFT)!
  type('')
  await until(() => findDraft(DRAFT) === null)
  saveDraft({ ...saved, text: 'newer' })
  leave()
  assert.equal(findDraft(DRAFT)?.text, 'newer')
})

async function lose(text: string) {
  type(text)
  await press()
  await land(false)
  await until(canSend)
}

test('a reply left in the box after a lost answer keeps its key', async () => {
  await lose('ok')
  await press()
  assert.equal(keys[1], keys[0])
  await arrive()
})

for (const [what, letGo] of [['emptied', ''], ['changed', 'ok then']] as const) {
  test(`a reply typed again after the box was ${what} gets a new key`, async () => {
    await lose('ok')
    type(letGo)
    type('ok')
    await press()
    assert.notEqual(keys[1], keys[0])
    await arrive()
  })
}

test('a reply emptied and typed again while the first is out gets a new key', async () => {
  type('ok')
  await press()
  type('')
  type('ok')
  await land(false)
  await until(canSend)
  await press()
  assert.notEqual(keys[1], keys[0])
  await arrive()
})

test('a reply emptied, left and typed again on return gets a new key', async () => {
  await lose('ok')
  type('')
  reopen()
  type('ok')
  await press()
  assert.notEqual(keys[1], keys[0])
  await arrive()
  type('ok')
  await press()
  assert.equal(new Set(keys).size, 3)
  await arrive()
})

test('a reply sent straight after typing is a draft from the moment the send starts', async () => {
  type('first')
  send()
  assert.equal(findDraft(DRAFT)?.text, 'first')
  await until(() => posted.length === 1)
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT), null)
})

test('a reply sent straight after typing and then emptied leaves no draft', async () => {
  type('first')
  await press()
  type('')
  await land(false)
  await until(() => findDraft(DRAFT) === null)
  reopen()
  assert.equal(box().value, '')
})

for (const typed of ['straight after typing', 'after the autosave'] as const) {
  test(`a reply sent ${typed} keeps its key over a page reload`, async () => {
    type('ok')
    if (typed === 'after the autosave') await until(() => findDraft(DRAFT)?.text === 'ok')
    await press()
    reloadPage()
    assert.equal(box().value, 'ok')
    await press()
    assert.ok(keys[0])
    assert.equal(keys[1], keys[0])
    await arrive()
    assert.equal(box().value, '')
    assert.equal(findDraft(DRAFT), null)
    type('ok')
    await press()
    assert.notEqual(keys[2], keys[0])
    await arrive()
  })
}

test('the autosave after a lost answer leaves the key with the draft', async () => {
  await pick('one.png')
  await lose('ok')
  await new Promise((next) => setTimeout(next, 700))
  reloadPage()
  await press()
  assert.equal(keys[1], keys[0])
  await arrive()
})

for (const [what, letGo] of [['emptied', ''], ['changed', 'ok then']] as const) {
  for (const pause of [0, 700]) {
    test(`a reply ${what}${pause ? ' and saved' : ''}, then typed again gets a new key, also over a page reload`, async () => {
      await lose('ok')
      type(letGo)
      await new Promise((next) => setTimeout(next, pause))
      type('ok')
      await new Promise((next) => setTimeout(next, pause))
      reloadPage()
      assert.equal(box().value, 'ok')
      await press()
      assert.notEqual(keys[1], keys[0])
      await arrive()
    })
  }
}

test('a reply changed after a page reload gets a new key', async () => {
  await lose('ok')
  reloadPage()
  type('ok then')
  await press()
  assert.notEqual(keys[1], keys[0])
  await arrive()
})

test('a reload that loses the quoted post still knows the reply, another quote is a new one', async () => {
  replyTo = 7
  leave()
  open()
  await lose('ok')
  replyTo = null
  reloadPage()
  await press()
  assert.equal(keys[1], keys[0])
  await land(false)
  await until(canSend)
  replyTo = 9
  reloadPage()
  await press()
  assert.equal(posted[2]?.replyTo, 9)
  assert.notEqual(keys[2], keys[0])
  await arrive()
})

test('an unchanged box in two tabs sends one key', async () => {
  type('ok')
  await until(() => findDraft(DRAFT)?.text === 'ok')
  await press()
  const old = answer
  reloadPage()
  await press()
  assert.equal(keys[1], keys[0])
  old(true)
  await rest()
  await arrive()
})

test('a reply that lands leaves what another tab wrote since', async () => {
  type('ok')
  await until(() => findDraft(DRAFT)?.text === 'ok')
  await press()
  saveDraft({ ...findDraft(DRAFT)!, text: 'newer' })
  await arrive()
  assert.equal(box().value, '')
  assert.equal(findDraft(DRAFT)?.text, 'newer')
  reloadPage()
  await press()
  assert.notEqual(keys[1], keys[0])
  await arrive()
})

test('sending an unchanged box keeps the newer copy from another tab and its key', async () => {
  type('older')
  await until(() => findDraft(DRAFT)?.text === 'older')
  saveDraft({ ...findDraft(DRAFT)!, text: 'newer', sendKey: { key: 'theirs', what: 'newer', account: false, replyTo: null } })
  await press()
  assert.equal(posted[0]?.text, 'older')
  assert.notEqual(keys[0], 'theirs')
  assert.equal(findDraft(DRAFT)?.text, 'newer')
  assert.equal(findDraft(DRAFT)?.sendKey?.key, 'theirs')
  await arrive()
  assert.equal(findDraft(DRAFT)?.text, 'newer')
})

test('the same words sent anonymously and from an account never share a key over a page reload', async () => {
  await lose('ok')
  meAnswer = async () => new Response(JSON.stringify({ id: '1', name: 'ann', renamed_at: null }))
  store.set(meAtom, 'ann')
  writePostAs('tech', true)
  try {
    reloadPage()
    await press()
    assert.equal(posted[1]?.asName, 'ann')
    assert.notEqual(keys[1], keys[0])
    await land(false)
    await until(canSend)
    store.set(meAtom, null)
    reloadPage()
    await press()
    assert.notEqual(keys[2], keys[1])
    await arrive()
    assert.ok(!JSON.stringify(findDraft(DRAFT)).includes('ann'))
  } finally {
    writePostAs('tech', false)
    store.set(meAtom, null)
  }
})

async function loseFiles() {
  await land(false)
  const draft = findDraft(DRAFT)!
  leave()
  letGoKeys(DRAFT)
  forgetUploads(draft.media.map((item) => item.key))
  dropDraft(DRAFT)
  await rest()
  saveDraft({ ...draft, media: draft.media.map((item) => ({ ...item, id: null })) })
  open()
  return draft.media.map((item) => item.key)
}
const takeOut = (key: string) => flushSync(() => probe().attach.props.children[1].props.images.onRemovePicture(key))
const add = async (name: string, content: string) => {
  probe().lead.props.onChange({ target: { files: [new File([content], name, { type: 'image/png' })], value: '' } })
  await until(() => pictures().includes(name))
}
async function losePicture(text: string) {
  await add('one.png', 'first picture')
  type(text)
  await press()
  const [key] = await loseFiles()
  assert.deepEqual(pictures(), [])
  send()
  assert.equal(words(), 're-add expired images')
  return key!
}

for (const pause of [0, 700]) {
  for (const first of ['taken out', 'added'] as const) {
    for (const text of ['ok', '']) {
      test(`the same picture ${first} first${pause ? ', with a pause' : ''}, sends ${text ? 'the reply' : 'a reply without words'} again as the same one`, async () => {
        const key = await losePicture(text)
        if (first === 'taken out') takeOut(key)
        else await add('again.png', 'first picture')
        await new Promise((next) => setTimeout(next, pause))
        if (first === 'taken out') await add('again.png', 'first picture')
        else takeOut(key)
        await new Promise((next) => setTimeout(next, pause))
        await press()
        assert.equal(keys[1], keys[0])
        assert.deepEqual(posted[1]?.imageIds, posted[0]?.imageIds)
        await loseFiles()
        takeOut(key)
        await add('again.png', 'first picture')
        await press()
        assert.equal(keys[2], keys[0])
        await arrive()
        assert.deepEqual(pictures(), [])
        assert.equal(findDraft(DRAFT), null)
      })
    }
  }
}

for (const [what, change] of [
  ['another picture', (key: string) => (takeOut(key), add('two.png', 'second picture'))],
  ['the same picture and words typed again', async (key: string) => {
    takeOut(key)
    type('')
    type('ok')
    await add('again.png', 'first picture')
  }],
  ['one picture more', async (key: string) => {
    takeOut(key)
    await add('again.png', 'first picture')
    await add('two.png', 'second picture')
  }],
  ['no picture', async (key: string) => takeOut(key)]
] as const) {
  test(`a reply sent again with ${what} is a new one`, async () => {
    await change(await losePicture('ok'))
    await press()
    assert.notEqual(keys[1], keys[0])
    await arrive()
  })
}

const pass = async (seconds: number) => {
  for (let i = 0; i < seconds; i += 1) mock.timers.tick(1000)
  await rest()
}
async function hang() {
  let land: () => void = nothing
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  holdUpload = new Promise((done) => (land = done))
  await pick('one.png')
  type('first')
  send()
  await until(() => asked > 0)
  assert.equal(asked, 1)
  assert.equal(canSend(), false)
  return async () => {
    holdUpload = null
    land()
    await rest()
  }
}

test('a picture that never gets an answer lets the reply be sent again', async () => {
  const landLate = await hang()
  await pass(125)
  assert.equal(canSend(), false)
  await pass(60)
  await until(canSend)
  assert.equal(words(), 'could not reach the server')
  assert.deepEqual(pictures(), ['one.png'])
  await landLate()
  await pass(5)
  assert.deepEqual([asked, posted.length], [1, 0])
  await press()
  assert.equal(asked, 2)
  assert.deepEqual(posted[0]?.imageIds, ['up-0'])
  await arrive()
  await until(() => pictures().length === 0)
})

test('a reply picture taken out while it hangs does not come back, and the words go out at once', async () => {
  const landLate = await hang()
  takeOut(probe().attach.props.children[1].props.images.pictures[0]!.key)
  await until(() => posted.length === 1)
  await pass(20)
  await landLate()
  assert.deepEqual(pictures(), [])
  assert.deepEqual([posted[0]?.text, posted[0]?.imageIds], ['first', []])
  answer(false)
  await until(canSend)
  assert.deepEqual([box().value, pictures()], ['first', []])
  assert.deepEqual([asked, posted.length], [1, 1])
})

test('a thread left while its picture hangs says so and keeps the reply', async () => {
  const landLate = await hang()
  leave()
  await pass(185)
  await landLate()
  assert.deepEqual(strandedNotice(), { title: 'could not reach the server', kept: true })
  assert.equal(findDraft(DRAFT)?.text, 'first')
  assert.equal(findDraft(DRAFT)?.media.length, 1)
  assert.deepEqual([asked, posted.length], [1, 0])
  open()
  assert.equal(canSend(), true)
  assert.deepEqual(pictures(), ['one.png'])
})

test('a reply picture cloudflare gives up on goes up again only when send is pressed', async () => {
  uploadStatuses = [524]
  type('first')
  await pick('one.png')
  send()
  await until(() => words() !== null)
  assert.equal(words(), 'could not reach the server')
  assert.deepEqual([asked, posted.length, canSend()], [1, 0, true])
  type('first and more')
  await until(() => findDraft(DRAFT)?.text === 'first and more')
  assert.equal(asked, 1)
  await press()
  assert.equal(asked, 2)
  await arrive()
})

const attach = async (name: string) => {
  probe().lead.props.onChange({ target: { files: [new File(['words'], name, { type: 'text/plain' })], value: '' } })
  await until(() => pictures().includes(name))
}
const removeOnly = () => takeOut(probe().attach.props.children[1].props.images.pictures[0]!.key)
const held = () => {
  let go: () => void = nothing
  const wait = new Promise<void>((done) => (go = done))
  return { wait, go: () => go() }
}

test('a file cut short after post was pressed goes up once more with a fresh check and is posted once', async () => {
  let checks = 0
  take = async () => `check-${(checks += 1)}`
  cuts = 1
  await attach('notes.txt')
  type('first')
  await press()
  assert.deepEqual(fileTokens, ['check-1', 'check-2'])
  assert.deepEqual(posted[0]?.fileId, 'file-2')
  await arrive()
  await rest()
  assert.equal(posted.length, 1)
  assert.equal(findDraft(DRAFT), null)
})

test('a file cut short twice after post was pressed says so and waits for post', async () => {
  cuts = 2
  await attach('notes.txt')
  type('first')
  send()
  await until(() => words() !== null)
  assert.equal(words(), 'could not reach the server')
  type('first and more')
  await until(() => findDraft(DRAFT)?.text === 'first and more')
  assert.deepEqual([fileTokens.length, posted.length, canSend()], [2, 0, true])
  await press()
  assert.equal(fileTokens.length, 3)
  await arrive()
})

test('a file cut short while writing goes up once more and post uses it', async () => {
  store.set(meAtom, 'ann')
  cuts = 1
  await attach('notes.txt')
  type('first')
  await until(() => findDraft(DRAFT)?.media[0]?.id === 'file-2')
  await press()
  assert.equal(fileTokens.length, 2)
  assert.equal(posted[0]?.fileId, 'file-2')
  await arrive()
})

test('a file cut short twice while writing is not sent by the next autosave', async () => {
  store.set(meAtom, 'ann')
  cuts = 2
  await attach('notes.txt')
  type('first')
  await until(() => fileTokens.length === 2)
  type('first and more')
  await until(() => findDraft(DRAFT)?.text === 'first and more')
  await rest()
  assert.equal(fileTokens.length, 2)
})

const ends = {
  'the file is taken out': removeOnly,
  'the draft is dropped after leaving': () => {
    leave()
    dropDraft(DRAFT)
  },
  'the account signs out': () => store.set(meAtom, null),
  'another account comes in': () => store.set(meAtom, 'bob')
}
const goesOn = (what: string, pressed: boolean) => {
  if (!pressed || ends[what as keyof typeof ends] !== removeOnly) return 0
  assert.deepEqual([posted[0]?.text, posted[0]?.fileId, words()], ['first', undefined, null])
  return 1
}
for (const [what, end] of Object.entries(ends)) {
  for (const pressed of [false, true]) {
    test(`the second try ${pressed ? 'post waits for' : 'made while writing'} stops when ${what}`, async () => {
      store.set(meAtom, 'ann')
      cuts = 1
      const second = held()
      holdAgain = second.wait
      await attach('notes.txt')
      type('first')
      if (pressed) send()
      await until(() => fileTokens.length === 2)
      end()
      await until(() => stopped === 1)
      second.go()
      await rest()
      assert.deepEqual([fileTokens.length, posted.length], [2, goesOn(what, pressed)])
    })

    test(`no second try ${pressed ? 'for a waiting post' : 'while writing'} once ${what}`, async () => {
      store.set(meAtom, 'ann')
      cuts = 1
      const first = held()
      holdUpload = first.wait
      await attach('notes.txt')
      type('first')
      if (pressed) send()
      await until(() => fileTokens.length === 1)
      end()
      await rest()
      first.go()
      await rest()
      await rest()
      assert.deepEqual([fileTokens.length, posted.length], [1, goesOn(what, pressed)])
    })
  }
}

test('a file taken out during its second try leaves the picture and the words to be posted', async () => {
  cuts = 1
  holdAgain = new Promise(nothing)
  await pick('one.png')
  await attach('notes.txt')
  type('first')
  send()
  await until(() => fileTokens.length === 2)
  takeOut(shownRow()[1]!)
  await until(() => posted.length === 1)
  assert.deepEqual([stopped, words()], [1, null])
  assert.deepEqual([posted[0]?.text, posted[0]?.imageIds, posted[0]?.fileId], ['first', ['up-0'], undefined])
  await arrive()
  assert.deepEqual([box().value, pictures(), findDraft(DRAFT)], ['', [], null])
})

test('a thread left after post was pressed still sends the second try and the reply', async () => {
  store.set(meAtom, 'ann')
  cuts = 1
  const first = held()
  holdUpload = first.wait
  await attach('notes.txt')
  type('first')
  send()
  await until(() => fileTokens.length === 1)
  leave()
  first.go()
  await until(() => posted.length === 1)
  assert.deepEqual([fileTokens.length, posted[0]?.fileId], [2, 'file-2'])
  await land()
  assert.equal(findDraft(DRAFT), null)
})

interface Checked {
  duration: number
  onloadedmetadata?: () => void
  onerror?: () => void
}
const checked: Checked[] = []
let holding = false
const holdChecks = () => {
  checked.length = 0
  holding = true
}
afterEach(() => {
  holding = false
})
const plain = document.createElement
Object.assign(document, {
  createElement: (name: string) => {
    if (name !== 'video' || !holding) return plain.call(document, name)
    const video = { ...nodeOf('video'), duration: 5, load: nothing, currentTime: 0 }
    checked.push(video as unknown as Checked)
    return video
  }
})
const asking = () => checked.filter((video) => video.onloadedmetadata)
const checkEnds = async (seconds = 5, at = -1) => {
  const video = asking().at(at)!
  video.duration = seconds
  flushSync(() => video.onloadedmetadata!())
  await rest()
}
const clip = (name = 'clip.mp4') => new File(['a clip'], name, { type: 'video/mp4' })
const choose = (...files: File[]) => probe().lead.props.onChange({ target: { files, value: '' } })
const hurry = async (words = 'first') => {
  holdChecks()
  type(words)
  choose(clip())
  assert.ok(!pictures().includes('clip.mp4'))
  send()
  await rest()
}

test('a comment sent while its video is checked waits and goes out once with it', async () => {
  await hurry()
  assert.deepEqual([posted.length, canSend()], [0, false])
  send()
  await rest()
  await checkEnds()
  await until(() => posted.length === 1)
  assert.deepEqual([posted[0]?.text, posted[0]?.fileId, fileTokens.length], ['first', 'file-1', 1])
  await arrive()
  await rest()
  assert.deepEqual([posted.length, box().value, pictures(), findDraft(DRAFT)], [1, '', [], null])
})

test('a video the check refuses stops the comment, says so and keeps the words', async () => {
  await hurry()
  await checkEnds(200)
  await until(canSend)
  assert.equal(words(), 'video too long. 2 minutes at most')
  assert.deepEqual([box().value, pictures(), posted.length, fileTokens.length], ['first', [], 0, 0])
  await press()
  assert.equal(posted[0]?.fileId, undefined)
  await arrive()
})

test('a check that never ends holds the comment for 15 seconds, then it goes out with the video', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  await hurry()
  await pass(14)
  assert.deepEqual([posted.length, canSend()], [0, false])
  await pass(1)
  await until(() => posted.length === 1)
  assert.equal(posted[0]?.fileId, 'file-1')
  await arrive()
})

test('a thread left while the video is checked still gets the comment with it', async () => {
  await hurry()
  leave()
  await checkEnds()
  await until(() => posted.length === 1)
  assert.deepEqual([posted[0]?.text, posted[0]?.fileId], ['first', 'file-1'])
  await land()
  assert.equal(findDraft(DRAFT), null)
})

test('a comment that fails after its thread was left during the check keeps words and video', async () => {
  await hurry()
  leave()
  await checkEnds()
  await until(() => posted.length === 1)
  await land(false)
  assert.equal(findDraft(DRAFT)?.media.length, 1)
  open()
  assert.deepEqual([box().value, pictures()], ['first', ['clip.mp4']])
  await press()
  assert.equal(keys[1], keys[0])
  await arrive()
})

test('a video refused after the thread was left is told on the page', async () => {
  await hurry()
  leave()
  await checkEnds(200)
  assert.deepEqual(strandedNotice(), { title: 'video too long. 2 minutes at most', kept: true })
  assert.equal(findDraft(DRAFT)?.text, 'first')
  assert.equal(posted.length, 0)
})

const moves = [['logging out', 'ann', null], ['switching accounts', 'ann', 'bob'], ['logging in', null, 'ann']] as const
for (const [what, from, to, account] of moves.flatMap((move) => [[...move, true], [...move, false]] as const)) {
  test(`${what} while the video of ${account ? 'an account' : 'an anonymous'} comment is checked sends and uploads nothing`, async () => {
    store.set(meAtom, from)
    writePostAs('tech', account)
    try {
      await hurry()
      flushSync(() => store.set(meAtom, to))
      await checkEnds()
      await until(canSend)
      assert.deepEqual([posted.length, box().value, pictures()], [0, 'first', ['clip.mp4']])
      assert.ok(words())
    } finally {
      writePostAs('tech', false)
    }
  })
}

test('a picture taken out while the video is checked stays out', async () => {
  await pick('one.png')
  await pick('two.png')
  await hurry()
  takeOut(probe().attach.props.children[1].props.images.pictures[0]!.key)
  await checkEnds()
  await until(() => posted.length === 1)
  assert.equal((posted[0]!.imageIds as string[]).length, 1)
  assert.equal(posted[0]!.fileId, 'file-1')
  await arrive()
})

test('words typed while the video is checked stay for the next comment', async () => {
  await hurry()
  type('first and more')
  await checkEnds()
  await until(() => posted.length === 1)
  assert.equal(posted[0]?.text, 'first')
  await arrive()
  assert.equal(box().value, 'and more')
})

test('two files picked one after the other both have to pass before the comment goes', async () => {
  holdChecks()
  type('first')
  choose(clip('one.mp4'))
  choose(clip('two.mp4'))
  send()
  await rest()
  await checkEnds(5, 1)
  assert.equal(posted.length, 0)
  await checkEnds(200, 0)
  await until(canSend)
  assert.equal(words(), 'video too long. 2 minutes at most')
  assert.deepEqual([posted.length, pictures()], [0, ['two.mp4']])
})

test('a refused file picked with a good one stops the comment and leaves the good one in the box', async () => {
  holdChecks()
  type('first')
  choose(new File(['x'], 'one.png', { type: 'image/png' }), clip())
  send()
  await rest()
  await checkEnds(200)
  await until(canSend)
  assert.equal(words(), 'video too long. 2 minutes at most')
  assert.deepEqual([posted.length, pictures()], [0, ['one.png']])
})

test('a file picked after the press waits for the next one', async () => {
  await hurry()
  choose(new File(['x'], 'late.png', { type: 'image/png' }))
  await until(() => pictures().includes('late.png'))
  await checkEnds()
  await until(() => posted.length === 1)
  assert.deepEqual([posted[0]?.imageIds ?? [], posted[0]?.fileId], [[], 'file-1'])
  await arrive()
  assert.deepEqual(pictures(), ['late.png'])
})

test('a lost picture picked again and sent at once is still the same comment', async () => {
  const key = await losePicture('ok')
  takeOut(key)
  choose(new File(['first picture'], 'again.png', { type: 'image/png' }))
  await press()
  assert.equal(keys[1], keys[0])
  assert.deepEqual(posted[1]?.imageIds, posted[0]?.imageIds)
  await arrive()
  assert.deepEqual([pictures(), findDraft(DRAFT)], [[], null])
})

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
  test(`the last words typed in a reply are a draft the moment ${what}`, () => {
    type('some')
    type('some long words')
    assert.equal(findDraft(DRAFT), null)
    go()
    assert.equal(findDraft(DRAFT)?.text, 'some long words')
  })

  test(`a reply emptied just before ${what} leaves no draft`, () => {
    type('first')
    go()
    type('')
    go()
    assert.equal(findDraft(DRAFT), null)
  })

  test(`words saved once when ${what} never come back after another tab sent or deleted them`, () => {
    type('first')
    go()
    dropDraft(DRAFT)
    go()
    tell('pagehide')
    assert.equal(findDraft(DRAFT), null)
  })

  test(`an unchanged reply box writes nothing over another tab when ${what}`, () => {
    type('older')
    go()
    saveDraft({ ...findDraft(DRAFT)!, text: 'newer' })
    go()
    assert.equal(findDraft(DRAFT)?.text, 'newer')
    dropDraft(DRAFT)
    go()
    assert.equal(findDraft(DRAFT), null)
  })

  test(`a reply on its way keeps its key when ${what}`, async () => {
    type('ok')
    await press()
    go()
    reloadPage()
    assert.equal(box().value, 'ok')
    await press()
    assert.ok(keys[0])
    assert.equal(keys[1], keys[0])
    await arrive()
    assert.equal(findDraft(DRAFT), null)
  })

  test(`words typed on while a reply sends are kept when ${what}, without the sent ones once it lands`, async () => {
    type('first')
    await press()
    type('first and more')
    go()
    assert.equal(findDraft(DRAFT)?.text, 'first and more')
    await arrive()
    assert.equal(box().value, 'and more')
    assert.equal(findDraft(DRAFT)?.text, 'and more')
  })

  test(`sent words stay out of the draft when ${what} right as the reply lands`, async () => {
    type('first')
    await press()
    type('first and more')
    const off = subscribeSent(go)
    await arrive()
    off()
    assert.equal(findDraft(DRAFT)?.text, 'and more')
  })

  test(`a reply that landed leaves no draft when ${what}`, async () => {
    type('first')
    await press()
    const off = subscribeSent(go)
    await arrive()
    off()
    go()
    assert.equal(findDraft(DRAFT), null)
  })

  test(`a draft gone before a log out stays gone when ${what}`, () => {
    store.set(meAtom, 'ann')
    try {
      type('first')
      go()
      assert.equal(findDraft(DRAFT)?.text, 'first')
      dropDraft(DRAFT)
      flushSync(() => store.set(meAtom, null))
      go()
      assert.equal(findDraft(DRAFT), null)
    } finally {
      store.set(meAtom, null)
    }
  })
}

test('coming back to the page saves nothing early, and a closed reply box listens no more', () => {
  type('some')
  seen('visible')
  assert.equal(findDraft(DRAFT), null)
  leave()
  dropDraft(DRAFT)
  tell('pagehide')
  assert.equal(findDraft(DRAFT), null)
})

const shownRow = () => probe().attach.props.children[1].props.images.pictures.map((item) => item.key)
const live = (id: string) => {
  const hit = made.findLast((node) => propsOf(node)?.id === id)
  assert.ok(hit, id)
  return propsOf(hit)!
}
const lead = (key: string) => flushSync(() => (live(`reply-primary-${key}`).onClick as (() => void) | undefined)?.())
const toFront = (key: string) => {
  for (const name of [' ', 'ArrowLeft', 'ArrowLeft', ' ']) flushSync(() => (live(`reply-drag-${key}`).onKeyDown as (e: unknown) => void)({ key: name, preventDefault: nothing, stopPropagation: nothing }))
}
async function sendThree(text: string, ...waits: string[]) {
  const free = new Map<string, () => void>()
  names = { began: [], cut: [], held: new Map(waits.map((name) => [name, new Promise<void>((done) => free.set(name, done))])) }
  for (const name of ['a.png', 'b.png', 'c.png']) await pick(name)
  if (text) type(text)
  send()
  await until(() => names!.began.length > 0)
  return { files: shownRow() as [string, string, string], names, land: (name: string) => free.get(name)!() }
}

for (const [what, act, want] of [
  ['the second taken out', ([, b]) => takeOut(b), ['a.png', 'c.png']],
  ['the last moved to the front', ([, , c]) => toFront(c), ['c.png', 'a.png', 'b.png']],
  ['the last made primary', ([, , c]) => lead(c), ['c.png', 'a.png', 'b.png']]
] as [string, (files: [string, string, string]) => void, string[]][]) {
  test(`a reply goes out as it is on screen: ${what} while it uploads`, async () => {
    const { files, land: finish } = await sendThree('first', 'a.png')
    act(files)
    assert.deepEqual(pictures(), want)
    finish('a.png')
    await until(() => posted.length === 1)
    assert.deepEqual([posted[0]?.text, posted[0]?.imageIds, posted[0]?.order], ['first', want, want])
    await arrive()
    assert.deepEqual([box().value, pictures(), findDraft(DRAFT)], ['', [], null])
  })
}

test('a reply whose pictures are all taken out while it sends goes out with its words alone', async () => {
  const { files, names } = await sendThree('first', 'a.png')
  for (const key of files) takeOut(key)
  await until(() => posted.length === 1)
  assert.deepEqual([names.began, names.cut], [['a.png'], ['a.png']])
  assert.deepEqual([posted[0]?.text, posted[0]?.imageIds, posted[0]?.order], ['first', [], []])
  await arrive()
  assert.deepEqual([box().value, findDraft(DRAFT)], ['', null])
})

test('a reply without words whose pictures are all taken out while it sends is not sent', async () => {
  const { files } = await sendThree('', 'a.png')
  for (const key of files) takeOut(key)
  await until(() => findDraft(DRAFT) === null)
  assert.deepEqual([posted.length, words(), canSend(), strandedNotice()], [0, null, false, null])
  type('second')
  await press()
  assert.deepEqual([posted[0]?.text, posted[0]?.imageIds], ['second', []])
  await arrive()
})

test('words typed after a reply without words was emptied stay in the box', async () => {
  const { files } = await sendThree('', 'a.png')
  type('second')
  for (const key of files) takeOut(key)
  await until(canSend)
  assert.deepEqual([posted.length, box().value], [0, 'second'])
})

test('a picture stays in the reply box while the post with it is on its way', async () => {
  const { files } = await sendThree('first')
  await until(() => posted.length === 1)
  takeOut(files[1])
  lead(files[2])
  assert.deepEqual(shownRow(), files)
  answer(false)
  await until(canSend)
  takeOut(files[1])
  await press()
  assert.deepEqual(posted[1]?.imageIds, ['a.png', 'c.png'])
  assert.notEqual(keys[1], keys[0])
  await arrive()
})

for (const back of [false, true]) {
  test(`a picture taken out before leaving the thread is not in the reply${back ? ', also for a box opened again' : ''}`, async () => {
    const { files, land: finish } = await sendThree('first', 'a.png')
    takeOut(files[1])
    leave()
    if (back) {
      open()
      assert.deepEqual(pictures(), ['a.png', 'c.png'])
      takeOut(files[2])
    }
    finish('a.png')
    await until(() => posted.length === 1)
    assert.deepEqual(posted[0]?.imageIds, back ? ['a.png'] : ['a.png', 'c.png'])
    await land()
    assert.equal(findDraft(DRAFT), null)
  })
}

test('one reply sent twice goes out the same both times when the first lands in between', async () => {
  const ann = new Response(JSON.stringify({ id: '1', name: 'ann', renamed_at: null }))
  let known: (res: Response) => void = nothing
  meAnswer = async () => ann.clone()
  store.set(meAtom, 'ann')
  writePostAs('tech', true)
  try {
    await sendThree('first')
    await until(() => posted.length === 1)
    const old = answer
    leave()
    open()
    meAnswer = () => new Promise((done) => (known = done))
    send()
    await rest()
    assert.equal(posted.length, 1)
    old(true)
    await rest()
    assert.deepEqual([box().value, pictures()], ['', []])
    known(ann.clone())
    await until(() => posted.length === 2)
    assert.deepEqual([posted[1], keys[1]], [posted[0], keys[0]])
    await arrive()
  } finally {
    writePostAs('tech', false)
    store.set(meAtom, null)
  }
})

for (const [what, from, to] of moves) {
  test(`${what} while the picture of an anonymous comment uploads posts nothing and keeps the words`, async () => {
    store.set(meAtom, from)
    const upload = held()
    holdUpload = upload.wait
    await pick('one.png')
    type('first')
    send()
    await until(() => asked === 1)
    flushSync(() => store.set(meAtom, to))
    upload.go()
    await until(canSend)
    await rest()
    assert.deepEqual([asked, posted.length, box().value, pictures()], [1, 0, 'first', ['one.png']])
    assert.equal(words(), 'who you post as changed')
  })
}

test('an anonymous comment stopped by a change of account after its thread was left says so and keeps the words', async () => {
  store.set(meAtom, 'ann')
  const upload = held()
  holdUpload = upload.wait
  await pick('one.png')
  type('first')
  send()
  await until(() => asked === 1)
  leave()
  store.set(meAtom, 'bob')
  upload.go()
  await until(() => strandedNotice() !== null)
  assert.deepEqual(strandedNotice(), { title: 'who you post as changed', kept: true })
  assert.deepEqual([asked, posted.length, findDraft(DRAFT)?.text], [1, 0, 'first'])
})
