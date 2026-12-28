import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactElement } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false',
  '/Face.tsx': 'export const Face = () => null',
  '/ComposerSlot.tsx': 'export function ComposerSlot(props) { globalThis.composer = props; return null }',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children'
}

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('/shield/dm-crypto.ts')) return { format: 'module', source: 'export const sendSealed = (...asked) => globalThis.sealed(...asked); export const forgetKeys = () => undefined', shortCircuit: true }
    if (url.endsWith('/shield/media.ts')) return { format: 'module', source: 'const seal = () => new Promise((done) => globalThis.seals.push(done)); export const sealPicture = seal; export const sealVideo = seal; export const sealVoice = seal', shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const probe = Object.entries(PROBES).find(([name]) => url.endsWith(name))?.[1]
    if (probe) return { format: 'module', source: probe, shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')
const { pass, passSeconds, startClock } = await import('./clock.ts')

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
    style: { setProperty: nothing, removeProperty: nothing },
    children: [],
    parentElement: null,
    scrollTo: nothing,
    requestSubmit: () => (propsOf(node)?.onSubmit as ((e: unknown) => void) | undefined)?.({ preventDefault: nothing }),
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
  Element: class {},
  MutationObserver: class {
    observe = nothing
    disconnect = nothing
  },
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
  dispatchEvent: nothing,
  document: { ...page, documentElement, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})


const keys: (string | null)[] = []
const peers: string[] = []
const bodies: { kind?: string; text?: string; images?: string[]; audio?: string; reply?: number }[] = []
const spoken: { id: number; from: string; text: string }[] = []
let lost = false
let hold: Promise<void> | null = null
let load: Promise<void> | null = null
let away = false
const secret = new Set<string>()
const SHIELD = { on: true, by: 'bob', at: 50 }
const KEYS = { me: { user_id: 'ann', kid: 'a' }, them: { user_id: 'bob', kid: 'b' } }
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  if (init.method !== 'POST') await load
  if (away && init.method !== 'POST') throw new TypeError('Failed to fetch')
  if (init.method !== 'POST' || !String(input).startsWith('/api/dm/')) {
    const peer = String(input).split('?')[0]!.split('/').at(-1)!
    return Response.json({ ...(secret.has(peer) ? { shield: SHIELD, keys: KEYS } : {}), lines: spoken.map((one) => ({ to: 'bob', at: 1, images: [], reply: null, ...one })) })
  }
  keys.push(new Headers(init.headers).get('idempotency-key'))
  bodies.push(JSON.parse(String(init.body)))
  peers.push(String(input).split('/').at(-1)!)
  await hold
  if (lost) throw new TypeError('Failed to fetch')
  return Response.json({ id: keys.length, from: 'ann', to: 'bob', text: 'ok', at: 1, images: [], reply: null }, { status: 201 })
}) as typeof fetch

const uploads: { finish: (id: string) => void; fail: () => void; take: () => void }[] = []
Object.assign(globalThis, {
  XMLHttpRequest: class {
    upload: { onprogress?: (e: object) => void } = {}
    status = 0
    responseText = ''
    onload = nothing
    open = nothing
    setRequestHeader = nothing
    getResponseHeader = () => null
    abort = nothing
    send() {
      const answer = (status: number, body: object) => {
        this.status = status
        this.responseText = JSON.stringify(body)
        this.onload()
      }
      uploads.push({ finish: (id) => answer(201, { id, duration_ms: 1000 }), fail: () => answer(413, { error: 'upload broke' }), take: () => this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 5 }) })
    }
  }
})

const sealedKeys: string[] = []
const sealedOut: unknown[][] = []
const sealedParts: unknown[] = []
const presses: (number | undefined)[] = []
const seals: ((what: unknown) => void)[] = []
Object.assign(globalThis, {
  seals,
  sealed: async (name: string, text: string, reply: number | null, parts: unknown, key: string, _as: string, press?: number) => {
    sealedOut.push([name, text, reply, key])
    sealedParts.push(parts)
    presses.push(press)
    keys.push(key)
    sealedKeys.push(key)
    await hold
    if (lost) showDmNotice('lost')
    return lost ? 'lost' : null
  }
})

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { append, closeAllDms, dmActiveAtom, dmAttach, dmMovedAtom, dmNoticeAtom, dmPromptAtom, dmThreadsAtom, openDm, patchShield, selectDm, showDmNotice } = await import('../src/infra/atoms/dm-atoms.ts')
const { failedLinesAtom, keepFailed, nextTurn } = await import('../src/infra/failed-lines.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { shieldConfigAtom, shieldStateAtom, unlockSheetAtom } = await import('../src/infra/atoms/shield-state.ts')

await import('../src/infra/shield/dm-crypto.ts')
await import('../src/infra/shield/media.ts')
startClock()

const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await pass(10)
  assert.ok(done(), 'timed out')
  await pass(30)
}

interface Probe {
  field: (slot: object) => ReactElement<{ value: string; onChange: (e: unknown) => void; ref: unknown }>
  send: ReactElement<{ children: ReactElement<{ 'aria-busy'?: boolean }> }>
}
const probe = () => (globalThis as unknown as { composer: Probe }).composer
const box = () => probe().field({}).props
let state: object = {}
const type = (value: string, took: { start: number; end: number } | null = null, back: object | null = null) => {
  const left = state
  state = back ?? {}
  flushSync(() => box().onChange({ target: { value }, currentTarget: { value }, took, left, back }))
  return state
}
const idle = () => !probe().send.props.children.props['aria-busy']
const submit = () => {
  const form = made.findLast((node) => node.nodeName === 'FORM' && propsOf(node)?.onSubmit)!
  flushSync(() => (propsOf(form)!.onSubmit as (e: unknown) => void)({ preventDefault: nothing }))
}
const press = async () => {
  const before = keys.length
  submit()
  await until(() => keys.length === before + 1 && idle())
}

const person = (name: string) => ({ id: name, name, avatar: null, verified: false, bio: '', presence: 'offline' as const })
store.set(meAtom, 'ann')
const root = createRoot(nodeOf('div') as unknown as Element)
flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(FriendChat))))))
flushSync(() => {
  openDm(person('cat'))
  openDm(person('bob'))
})
after(() => {
  flushSync(() => root.unmount())
})

async function lose() {
  keys.length = 0
  type('ok')
  lost = true
  await press()
  lost = false
  assert.equal(box().value, 'ok')
}

test('a direct message left in the box keeps its key, also over a thread switch', async () => {
  await lose()
  flushSync(() => selectDm('cat'))
  assert.equal(box().value, '')
  flushSync(() => selectDm('bob'))
  await press()
  assert.equal(keys[1], keys[0])
  assert.equal(box().value, '')
  type('ok')
  await press()
  assert.notEqual(keys[2], keys[0])
})

for (const [what, letGo] of [['emptied', ''], ['changed', 'ok then']] as const) {
  test(`a direct message typed again after the box was ${what} gets a new key`, async () => {
    await lose()
    type(letGo)
    type('ok')
    await press()
    assert.notEqual(keys[1], keys[0])
  })
}

test('a direct message emptied and typed again while the first is out gets a new key', async () => {
  keys.length = 0
  type('ok')
  let free: () => void = nothing
  hold = new Promise((done) => (free = done))
  lost = true
  submit()
  await until(() => keys.length === 1)
  type('')
  type('ok')
  free()
  hold = null
  await until(idle)
  lost = false
  await press()
  assert.notEqual(keys[1], keys[0])
})

test('an encrypted direct message keeps its key while left alone, and gets a new one once let go', async () => {
  flushSync(() => patchShield('bob', { on: true }))
  sealedKeys.length = 0
  await lose()
  await press()
  assert.equal(box().value, '')
  assert.equal(sealedKeys[1], sealedKeys[0])
  for (const letGo of ['', 'ok then']) {
    sealedKeys.length = 0
    await lose()
    type(letGo)
    type('ok')
    await press()
    assert.equal(sealedKeys.length, 2)
    assert.notEqual(sealedKeys[1], sealedKeys[0])
  }
  flushSync(() => patchShield('bob', { on: false }))
})

test('a direct message waits in the box until its conversation has loaded', async () => {
  keys.length = 0
  let free: () => void = nothing
  load = new Promise((done) => (free = done))
  flushSync(() => openDm(person('dot')))
  type('first words')
  submit()
  await pass(50)
  assert.deepEqual([keys.length, box().value, idle()], [0, 'first words', false])
  free()
  load = null
  await until(() => keys.length === 1 && idle())
  assert.equal(box().value, '')
  flushSync(() => selectDm('bob'))
})

test('a direct message whose conversation did not load stays in the box, and trying again sends it', async () => {
  keys.length = 0
  bodies.length = 0
  away = true
  flushSync(() => openDm(person('eve')))
  type('kept words')
  submit()
  await until(() => idle() && !!store.get(dmNoticeAtom)?.retry)
  assert.deepEqual([keys.length, box().value], [0, 'kept words'])
  away = false
  const { retry } = store.get(dmNoticeAtom)!
  flushSync(() => selectDm('bob'))
  flushSync(() => retry!())
  await until(() => keys.length === 1 && idle())
  assert.equal(bodies[0]!.text, 'kept words')
  flushSync(() => selectDm('eve'))
  assert.equal(box().value, '')
  flushSync(() => selectDm('bob'))
})

const picture = (id: string) => ({ key: `key-${id}`, file: new File(['x'], 'x.png'), previewUrl: `blob:${id}`, status: 'ready' as const, id })
const attach = (...ids: string[]) => flushSync(() => store.set(dmAttach('bob').picturesAtom, ids.map(picture)))
const pictures = () => store.get(dmAttach('bob').readyIdsAtom)

async function out(text: string, ...ids: string[]) {
  keys.length = 0
  bodies.length = 0
  if (ids.length) attach(...ids)
  type(text)
  let free: () => void = nothing
  hold = new Promise((done) => (free = done))
  submit()
  await until(() => keys.length === 1)
  return async (fails: boolean) => {
    lost = fails
    free()
    hold = null
    await until(idle)
    lost = false
  }
}
const tidy = async () => {
  type('')
  attach()
  await pass(800)
}

test('a direct message that failed while other words were typed comes back whole, once the box is empty', async () => {
  const answer = await out('old words', 'photo')
  type('next words')
  await answer(true)
  assert.equal(box().value, 'next words')
  assert.deepEqual(pictures(), [])
  await press()
  assert.equal(bodies[1]!.text, 'next words')
  assert.equal(bodies[1]!.images?.length ?? 0, 0)
  await until(() => box().value === 'old words')
  assert.deepEqual(pictures(), ['photo'])
  assert.equal(keys.length, 2, 'nothing goes out by itself')
  await press()
  assert.equal(keys[2], keys[0])
  await tidy()
})

test('a photo without words never goes out with the words typed after it', async () => {
  const answer = await out('', 'alone')
  type('next words')
  await answer(true)
  assert.deepEqual(pictures(), [])
  type('')
  await until(() => pictures().length === 1)
  assert.equal(box().value, '')
  await tidy()
})

test('words added to a direct message on its way stay with it when it fails', async () => {
  const answer = await out('hello', 'photo')
  type('hello there')
  await answer(true)
  assert.equal(box().value, 'hello there')
  assert.deepEqual(pictures(), ['photo'])
  await tidy()
  assert.equal(box().value, '')
})

test('new words that happen to hold the old ones do not swallow them', async () => {
  const answer = await out('ok', 'photo')
  for (const text of ['l', 'lo', 'loo', 'look']) type(text)
  await answer(true)
  assert.equal(box().value, 'look')
  assert.deepEqual(pictures(), [])
  type('')
  await until(() => box().value === 'ok')
  assert.deepEqual(pictures(), ['photo'])
  await tidy()
})

for (const [what, edits, left] of [
  ['one edit that replaces the sent words keeps the new ones whole', [['okay see you', 0, 2]], 'okay see you'],
  ['words typed straight on after the sent ones stay without them', [['okay see you', 2, 2]], 'ay see you'],
  ['one edit of the words typed since leaves the sent ones out', [['ok see yu', 2, 2], ['ok see you', 7, 9]], 'see you'],
  ['one edit that replaces the sent words after others were put in front keeps all', [['so ok', 0, 0], ['so not ok', 3, 5]], 'so not ok'],
  ['one edit that puts the sent words in again leaves nothing behind', [['ok ', 0, 2]], ''],
  ['one edit that is taken back leaves nothing behind', [['okay see you', 0, 2], ['ok', 0, 0]], '']
] as const) {
  test(`while a direct message is on its way, ${what}`, async () => {
    const answer = await out('ok')
    for (const [text, start, end] of edits) type(text, { start, end })
    await answer(false)
    assert.equal(box().value, left)
    await tidy()
  })
}

test('while a direct message is on its way, undo and redo bring back what each text was', async () => {
  for (const other of ['okay see you', 'hello']) {
    for (const [last, left] of [['sent', ''], ['more', 'hi'], ['other', other]] as const) {
      const answer = await out('ok')
      const states = { sent: state, more: type('ok hi', { start: 2, end: 2 }), other: type(other, { start: 0, end: 5 }) }
      type('ok hi', null, states.more)
      type('ok', null, states.sent)
      if (last !== 'sent') type('ok hi', null, states.more)
      if (last === 'other') type(other, null, states.other)
      await answer(false)
      assert.equal(box().value, left, `${other}, ${last}`)
      await tidy()
    }
  }
})

for (const [what, sent, edits, more, whole] of [
  ['after the sent words', 'hello there', [['hello theregood ', 11, 11]], 'morning', 'good morning'],
  ['on a new line after the sent words', 'hello there', [['hello there\ngood\n', 11, 11]], 'morning', 'good\nmorning'],
  ['in front of the sent words', 'hello there', [['good hello there', 0, 0]], 'morning', 'good morning'],
  ['after a sent letter that the next word begins with', 'a', [['apple ', 1, 1]], 'pie', 'pple pie'],
  ['over a sent letter that the new word begins with', 'a', [['apple ', 0, 1]], 'pie', 'apple pie'],
  ['after the sent letter was taken out', 'a', [['', 0, 1], ['a', 0, 0], ['apple ', 1, 1]], 'pie', 'apple pie']
] as const) {
  test(`a space typed ${what} is still there when a direct message lands`, async () => {
    const answer = await out(sent)
    for (const [text, start, end] of edits) type(text, { start, end })
    await answer(false)
    type(box().value + more)
    await press()
    assert.deepEqual(bodies.map((one) => one.text), [sent, whole])
    assert.equal(box().value, '')
    await tidy()
  })
}

const asItLands = async (act: () => boolean) => {
  for (let i = 0; i < 2000; i += 1) {
    if (act()) return
    await Promise.resolve()
  }
  assert.fail('the answer never came')
}
const enterAsItLands = async (answer: (fails: boolean) => Promise<void>) => {
  const landing = answer(false)
  await asItLands(() => {
    submit()
    return keys.length === 2
  })
  await landing
  await until(idle)
}

for (const [what, locked, ids] of [
  ['a direct message', false, []],
  ['a direct message with a picture', false, ['photo']],
  ['an encrypted direct message', true, []]
] as const) {
  test(`enter pressed as ${what} lands sends only the words typed since`, async () => {
    flushSync(() => patchShield('bob', { on: locked }))
    sealedOut.length = 0
    const answer = await out('hello', ...ids)
    type('hello good')
    await enterAsItLands(answer)
    assert.deepEqual(locked ? sealedOut.map(([, text]) => text) : bodies.map((one) => one.text), ['hello', 'good'])
    if (!locked) assert.deepEqual(bodies.map((one) => one.images?.length ?? 0), [ids.length, 0])
    assert.equal(box().value, '')
    assert.deepEqual(pictures(), [])
    flushSync(() => patchShield('bob', { on: false }))
    await tidy()
  })
}

test('a letter typed as a direct message lands does not bring the sent words back', async () => {
  const answer = await out('hello', 'photo')
  type('hello good')
  const landing = answer(false)
  await asItLands(() => {
    if (pictures().length > 0) return false
    type(`${box().value}s`, { start: box().value.length, end: box().value.length })
    return true
  })
  await landing
  assert.equal(box().value, 'goods')
  await press()
  assert.deepEqual(bodies.map((one) => one.text), ['hello', 'goods'])
  await tidy()
})

test('a reply and its direct message leave the box in one step, never into the next one', async () => {
  const reply = { id: 77, from: 'bob', text: 'a question', at: 1, images: [], reply: null }
  flushSync(() => keepFailed({ turn: 0, who: 'ann', place: 'dm:bob', key: 'reply-key', text: 'hello', reply, pictures: [], video: null }))
  await until(() => box().value === 'hello')
  const answer = await out('hello')
  type('hello good')
  await enterAsItLands(answer)
  assert.deepEqual(bodies.map((one) => [one.text, one.reply ?? null]), [['hello', 77], ['good', null]])
  await tidy()
})

const composing = (shown: string) => {
  const ref = box().ref as { current: unknown }
  const field = { value: shown, focus: nothing, setSelectionRange: nothing }
  ref.current = field
  return {
    write: (value: string) => {
      const was = field.value
      field.value = value
      flushSync(() => box().onChange({ target: field, currentTarget: field, took: { start: was.length, end: was.length }, was }))
    },
    over: () => {
      ref.current = null
    }
  }
}

test('words being composed when a direct message lands stay without the sent ones', async () => {
  const answer = await out('hello')
  const keyboard = composing('hello')
  keyboard.write('hello go')
  await answer(false)
  assert.equal(box().value, 'go')
  keyboard.write('hello goo')
  keyboard.write('hello good')
  assert.equal(box().value, 'good')
  keyboard.over()
  await press()
  assert.deepEqual(bodies.map((one) => one.text), ['hello', 'good'])
  assert.equal(box().value, '')
  await tidy()
})

test('after composing, the sent words typed again by hand stay', async () => {
  const answer = await out('hello')
  const keyboard = composing('hello')
  keyboard.write('hello go')
  await answer(false)
  keyboard.write('hello good')
  const field = (box().ref as { current: { value: string } }).current
  field.value = 'good'
  keyboard.write('hello good')
  assert.equal(box().value, 'hello good')
  keyboard.over()
  await tidy()
})

test('a direct message whose replaced words are undone stays in the box once when it fails', async () => {
  const answer = await out('ok')
  const more = type('ok hi', { start: 2, end: 2 })
  type('okay', { start: 0, end: 5 })
  type('ok hi', null, more)
  await answer(true)
  assert.equal(box().value, 'ok hi')
  assert.equal(store.get(failedLinesAtom).length, 0)
  await tidy()
})

test('a sent word typed again by hand stays, also after an undo to it', async () => {
  const answer = await out('ok')
  type('', { start: 0, end: 2 })
  type('o', { start: 0, end: 0 })
  const again = type('ok', { start: 1, end: 1 })
  type('ok hi', { start: 2, end: 2 })
  type('ok', null, again)
  await answer(false)
  assert.equal(box().value, 'ok')
  await tidy()
})

test('undo to words from before the send leaves only what was not sent', async () => {
  for (const [before, left] of [['ok hi', 'hi'], ['hello', 'hello']] as const) {
    const old = type(before)
    const answer = await out('ok')
    type('okay', { start: 0, end: 2 })
    type(before, null, old)
    await answer(false)
    assert.equal(box().value, left)
    await tidy()
  }
})

test('a direct message replaced in one edit comes back by itself when it fails', async () => {
  const answer = await out('ok')
  type('okay see you', { start: 0, end: 2 })
  await answer(true)
  assert.equal(box().value, 'okay see you')
  await press()
  assert.equal(bodies[1]!.text, 'okay see you')
  await until(() => box().value === 'ok')
  await tidy()
})

test('trying a direct message again after switching accounts sends nothing', async () => {
  const answer = await out('from ann')
  type('next words')
  await answer(true)
  const { retry } = store.get(dmNoticeAtom)!
  type('')
  flushSync(() => store.set(meAtom, 'dan'))
  flushSync(() => closeAllDms())
  flushSync(() => openDm(person('bob')))
  flushSync(() => retry!())
  await pass(100)
  assert.equal(keys.length, 1)
  flushSync(() => store.set(meAtom, 'ann'))
  flushSync(() => closeAllDms())
  flushSync(() => openDm(person('bob')))
  await until(() => box().value === 'from ann')
  await tidy()
})

test('trying a direct message again sends that one, not the words typed since', async () => {
  const answer = await out('old words', 'photo')
  type('next words')
  await answer(true)
  assert.ok(store.get(dmNoticeAtom)?.retry)
  flushSync(() => store.get(dmNoticeAtom)!.retry!())
  await until(() => keys.length === 2 && idle())
  assert.equal(bodies[1]!.text, 'old words')
  assert.deepEqual(bodies[1]!.images, ['photo'])
  assert.equal(keys[1], keys[0])
  assert.equal(box().value, 'next words')
  await tidy()
  assert.equal(box().value, '')
})

test('a failed direct message that did arrive is not given back', async () => {
  const answer = await out('made it')
  type('next words')
  flushSync(() => append('bob', { id: 9000, from: 'ann', text: 'made it', at: 1, images: [], reply: null }))
  await answer(true)
  type('')
  await pass(900)
  assert.equal(box().value, '')
  await tidy()
})

const posted = (id: number, text: string, images: string[] = [], from = 'ann') => flushSync(() => append('bob', { id, from, text, at: 1, images, reply: null }))
const rest = (ms = 900) => pass(ms)

test('a failed direct message in the box goes away once it turns out to be posted', async (t) => {
  const freed: string[] = []
  t.mock.method(URL, 'revokeObjectURL', (url: string) => void freed.push(url))
  await (await out('saved after all', 'photo'))(true)
  assert.equal(box().value, 'saved after all')
  posted(9100, 'someone else')
  posted(9101, 'saved after all', ['photo'], 'bob')
  await rest(50)
  assert.equal(box().value, 'saved after all')
  posted(9102, 'saved after all', ['photo'])
  await until(() => box().value === '')
  assert.deepEqual(pictures(), [])
  assert.ok(freed.includes('blob:photo'))
  await rest()
  assert.equal(box().value, '')
  assert.equal(keys.length, 1)
  await tidy()
})

test('a direct message posted before its send failed leaves the box', async () => {
  const answer = await out('heard first')
  posted(9110, 'heard first')
  await rest(50)
  assert.equal(box().value, 'heard first')
  await answer(true)
  await until(() => box().value === '')
  await tidy()
})

test('a failed direct message changed or typed again stays when the first one is posted', async () => {
  await (await out('first words'))(true)
  type('first words, and more')
  posted(9120, 'first words')
  await rest(50)
  assert.equal(box().value, 'first words, and more')
  await tidy()
  await (await out('lol'))(true)
  type('')
  type('lol')
  posted(9121, 'lol')
  await rest(50)
  assert.equal(box().value, 'lol')
  await tidy()
})

test('one posted direct message takes only one of two failed ones with the same words', async () => {
  const answer = await out('twice')
  type('next words')
  await answer(true)
  type('twice')
  lost = true
  await press()
  lost = false
  assert.equal(box().value, 'twice')
  posted(9130, 'twice')
  await until(() => box().value === '')
  await until(() => box().value === 'twice')
  await rest(50)
  assert.equal(box().value, 'twice')
  await tidy()
})

test('an untouched direct message set aside and posted meanwhile does not come back', async () => {
  await (await out('for ann only'))(true)
  flushSync(() => store.set(meAtom, 'dan'))
  await rest(50)
  assert.equal(box().value, '')
  posted(9140, 'for ann only')
  flushSync(() => store.set(meAtom, 'ann'))
  await rest()
  assert.equal(box().value, '')
  await tidy()
})

test('a failed direct message comes back when the one waiting before it had arrived', async () => {
  posted(9150, 'came through')
  const waits = (text: string) => keepFailed({ turn: nextTurn(), who: 'ann', place: 'dm:bob', key: `key of ${text}`, text, reply: null, pictures: [], video: null, voice: null, after: '9149' })
  flushSync(() => {
    waits('came through')
    waits('still waits')
  })
  await until(() => box().value === 'still waits')
  assert.deepEqual(store.get(failedLinesAtom), [])
  await tidy()
})

test('a failed direct message follows a friend who changed their name', async () => {
  const answer = await out('for bob', 'photo')
  await answer(true)
  flushSync(() => store.set(dmMovedAtom, { from: 'bob', to: 'bobby' }))
  assert.equal(box().value, '')
  flushSync(() => openDm(person('bobby')))
  await until(() => box().value === 'for bob')
  assert.deepEqual(store.get(dmAttach('bobby').readyIdsAtom), ['photo'])
  type('')
  flushSync(() => dmAttach('bobby').clear())
  flushSync(() => openDm(person('bob')))
  await tidy()
})

test('a direct message waits in its own thread', async () => {
  flushSync(() => openDm(person('cat')))
  flushSync(() => openDm(person('bob')))
  const answer = await out('for bob')
  type('')
  flushSync(() => selectDm('cat'))
  await answer(true)
  await pass(800)
  assert.equal(store.get(dmActiveAtom), 'cat')
  assert.equal(box().value, '')
  flushSync(() => selectDm('bob'))
  await until(() => box().value === 'for bob')
  await tidy()
})

for (const when of ['while it is sending', 'while it is in the box', 'after its answer came'] as const) {
  test(`a failed direct message stays with its account ${when}`, async () => {
    const answer = await out('from ann', 'mine')
    if (when === 'while it is in the box') await answer(true)
    flushSync(() => store.set(meAtom, 'dan'))
    flushSync(() => closeAllDms())
    flushSync(() => openDm(person('bob')))
    if (when !== 'while it is in the box') await answer(when === 'while it is sending')
    await pass(800)
    assert.equal(box().value, '')
    assert.deepEqual(pictures(), [])
    flushSync(() => store.set(meAtom, 'ann'))
    flushSync(() => closeAllDms())
    flushSync(() => openDm(person('bob')))
    if (when === 'after its answer came') await pass(800)
    else await until(() => box().value === 'from ann')
    assert.deepEqual(pictures(), when === 'after its answer came' ? [] : ['mine'])
    assert.equal(box().value, when === 'after its answer came' ? '' : 'from ann')
    assert.equal(keys.length, 1)
    await tidy()
  })
}

const as = (name: string) => {
  flushSync(() => store.set(meAtom, name))
  flushSync(() => closeAllDms())
  flushSync(() => openDm(person('cat')))
  flushSync(() => openDm(person('bob')))
}
const voice = () => store.get(dmAttach('bob').voiceAtom)
async function speaking(text: string) {
  as('ann')
  await tidy()
  for (const list of [keys, bodies, peers, uploads]) list.length = 0
  dmAttach('bob').addVoice(new Blob(['voice']), 1000)
  type(text)
  await until(() => uploads.length === 1)
  submit()
  await pass(20)
  assert.equal(keys.length, 0)
  return uploads[0]!
}
const sentOut = () => bodies.map((body, i) => [peers[i], body.text, body.audio ?? null])

test('a voice message to a friend that never gets an answer frees send, stays in the box and goes out once when send is pressed', async () => {
  const upload = await speaking('with a voice')
  upload.take()
  await passSeconds(170)
  assert.equal(idle(), false)
  await passSeconds(11)
  assert.equal(idle(), true)
  assert.equal(store.get(dmNoticeAtom)?.words, 'could not send the voice message')
  assert.deepEqual([box().value, voice()?.status], ['with a voice', 'error'])
  upload.finish('late')
  await pass(900)
  assert.deepEqual([keys.length, uploads.length], [0, 1])
  dmAttach('bob').retryVoice()
  await until(() => uploads.length === 2)
  uploads[1]!.finish('v1')
  await until(() => voice()?.status === 'ready')
  await press()
  assert.deepEqual(sentOut(), [['bob', 'with a voice', 'v1']])
  assert.deepEqual([box().value, voice()], ['', null])
})

test('taking out a file that never gets an answer sends the words to a friend at once', async () => {
  const upload = await speaking('only words')
  dmAttach('bob').removeVoice()
  await until(() => keys.length === 1 && idle())
  type('more')
  await press()
  upload.finish('late')
  await pass(900)
  assert.deepEqual(sentOut(), [
    ['bob', 'only words', null],
    ['bob', 'more', null]
  ])
  assert.deepEqual([box().value, voice()], ['', null])
})

test('taking out a voice message sent alone that never gets an answer sends nothing and says nothing', async () => {
  await speaking('')
  flushSync(() => store.set(dmNoticeAtom, null))
  assert.equal(idle(), false)
  dmAttach('bob').removeVoice()
  await until(idle)
  await pass(900)
  assert.deepEqual([keys.length, store.get(dmNoticeAtom)], [0, null])
  type('more')
  await press()
  assert.deepEqual(sentOut(), [['bob', 'more', null]])
})

test('a direct message still uploading goes to the friend it was written to', async () => {
  const upload = await speaking('for bob')
  flushSync(() => selectDm('cat'))
  type('for cat')
  upload.finish('v1')
  await until(() => keys.length === 1)
  assert.deepEqual(sentOut(), [['bob', 'for bob', 'v1']])
  assert.equal(box().value, 'for cat')
  type('')
  flushSync(() => selectDm('bob'))
  assert.equal(box().value, '')
  assert.equal(voice(), null)
})

test('a direct message still uploading is never sent as the next account', async () => {
  const upload = await speaking('from ann')
  as('dan')
  assert.equal(box().value, '')
  assert.equal(voice(), null)
  assert.ok(idle())
  upload.finish('v2')
  await pass(900)
  assert.deepEqual(sentOut(), [])
  assert.equal(box().value, '')
  type('from dan')
  await press()
  assert.deepEqual(sentOut(), [['bob', 'from dan', null]])
  as('ann')
  await until(() => box().value === 'from ann')
  assert.equal(voice()?.audio?.id, 'v2')
  await tidy()
  flushSync(() => dmAttach('bob').removeVoice())
})

test('a direct message still uploading and the words typed since both follow their account', async () => {
  const upload = await speaking('from ann')
  type('from ann and more')
  as('dan')
  assert.equal(box().value, '')
  upload.finish('v2b')
  await pass(900)
  assert.deepEqual(sentOut(), [])
  assert.equal(box().value, '')
  as('ann')
  const seen: string[] = []
  for (let i = 0; i < 2; i += 1) {
    await until(() => box().value !== '')
    seen.push(box().value)
    type('')
    flushSync(() => dmAttach('bob').removeVoice())
  }
  assert.deepEqual(seen.sort(), ['and more', 'from ann'])
  await pass(900)
  assert.equal(box().value, '')
  await tidy()
})

test('a direct message still uploading goes out once when its account is back in time', async () => {
  const upload = await speaking('from ann')
  as('dan')
  as('ann')
  upload.finish('v3')
  await until(() => keys.length === 1)
  await pass(900)
  assert.deepEqual(sentOut(), [['bob', 'from ann', 'v3']])
  assert.equal(box().value, '')
  assert.equal(voice(), null)
})

test('a direct message whose upload breaks after an account switch waits whole for its account', async () => {
  const upload = await speaking('broken')
  as('dan')
  upload.fail()
  await pass(900)
  assert.equal(box().value, '')
  assert.equal(voice(), null)
  as('ann')
  await until(() => box().value === 'broken')
  assert.equal(voice()?.status, 'error')
  assert.deepEqual(sentOut(), [])
  await tidy()
  flushSync(() => dmAttach('bob').removeVoice())
})

test('a direct message still uploading follows a friend who changed their name', async () => {
  const upload = await speaking('for bobby')
  flushSync(() => openDm(person('bobby')))
  flushSync(() => store.set(dmMovedAtom, { from: 'bob', to: 'bobby' }))
  upload.finish('v5')
  await until(() => keys.length === 1)
  assert.deepEqual(sentOut(), [['bobby', 'for bobby', 'v5']])
  flushSync(() => selectDm('bob'))
  assert.equal(box().value, '')
})

test('words typed while a direct message uploads stay in the box', async () => {
  const upload = await speaking('pressed')
  type('pressed and more')
  upload.finish('v6')
  await until(() => keys.length === 1 && idle())
  assert.deepEqual(sentOut(), [['bob', 'pressed', 'v6']])
  assert.equal(box().value, 'and more')
  assert.equal(voice(), null)
  await tidy()
})

const signIn = (name: string | null | undefined) => {
  flushSync(() => store.set(meAtom, name))
  flushSync(() => closeAllDms())
  if (name) flushSync(() => openDm(person('bob')))
}

for (const [what, between] of [
  ['signing out and in', [null, 'dan']],
  ['switching in another tab', [undefined, 'dan']]
] as const) {
  test(`words in the direct message box follow their account after ${what}`, async () => {
    keys.length = 0
    attach('mine')
    type('from ann')
    flushSync(() => openDm(person('cat')))
    type('for cat')
    for (const name of between) signIn(name)
    assert.equal(box().value, '')
    assert.deepEqual(pictures(), [])
    await rest()
    assert.equal(box().value, '')
    flushSync(() => openDm(person('cat')))
    assert.equal(box().value, '')
    await rest()
    assert.equal(box().value, '')
    signIn('ann')
    await until(() => box().value === 'from ann')
    assert.deepEqual(pictures(), ['mine'])
    await tidy()
    flushSync(() => openDm(person('cat')))
    await until(() => box().value === 'for cat')
    type('')
    flushSync(() => selectDm('bob'))
    await rest()
    assert.equal(keys.length, 0)
  })
}

test('words typed while a direct message is on its way follow their account', async () => {
  const answer = await out('on its way')
  type('next words')
  signIn('dan')
  assert.equal(box().value, '')
  await answer(false)
  await rest()
  assert.equal(box().value, '')
  signIn('ann')
  await until(() => box().value === 'next words')
  await tidy()
  assert.equal(box().value, '')
})

test('a direct message still waiting for its photo is not sent by the next account', async () => {
  keys.length = 0
  type('from ann')
  let up: () => void = nothing
  dmAttach('bob').settle = () => new Promise<void>((done) => (up = done))
  submit()
  signIn('dan')
  type('dan is typing')
  up()
  await until(idle)
  await rest()
  assert.equal(keys.length, 0)
  assert.equal(box().value, 'dan is typing')
  signIn('ann')
  await until(() => box().value === 'from ann')
  await tidy()
})

const holdNext = () => {
  let free: () => void = nothing
  hold = new Promise((done) => (free = done))
  return async (fails: boolean) => {
    lost = fails
    free()
    await pass(50)
    lost = false
  }
}
async function carried(text: string) {
  const upload = await speaking(text)
  as('dan')
  as('ann')
  return async (id: string) => {
    const answer = holdNext()
    const before = keys.length
    upload.finish(id)
    await until(() => keys.length === before + 1)
    return answer
  }
}
async function pressHeld(text: string) {
  type(text)
  const answer = holdNext()
  const before = keys.length
  submit()
  await until(() => keys.length === before + 1)
  return answer
}
const drained = async () => {
  hold = null
  for (let i = 0; i < 4; i += 1) {
    await tidy()
    flushSync(() => dmAttach('bob').removeVoice())
  }
  assert.equal(box().value, '')
}

for (const first of ['the other is saved', 'it fails'] as const) {
  test(`a direct message that fails next to another one to the same friend keeps its own key when ${first} first`, async () => {
    const answerA = await (await carried('message a'))('k1')
    const answerB = await pressHeld('message b')
    assert.notEqual(keys[0], keys[1])
    if (first === 'it fails') await answerA(true)
    await answerB(false)
    if (first === 'the other is saved') await answerA(true)
    hold = null
    type('message c')
    await press()
    await until(() => box().value === 'message a')
    await press()
    assert.deepEqual(
      bodies.map((body) => body.text),
      ['message a', 'message b', 'message c', 'message a']
    )
    assert.equal(keys[3], keys[0])
    assert.equal(new Set(keys).size, 3)
    await drained()
  })
}

test('a failed direct message in the box keeps its key when another one to the same friend goes out first', async () => {
  const send = await carried('message a')
  type('message b')
  lost = true
  await press()
  lost = false
  assert.equal(box().value, 'message b')
  await (await send('k-box'))(false)
  hold = null
  assert.equal(box().value, 'message b')
  await press()
  assert.deepEqual(
    bodies.map((body) => body.text),
    ['message b', 'message a', 'message b']
  )
  assert.equal(keys[2], keys[0])
  assert.notEqual(keys[1], keys[0])
  await drained()
})

test('two failed direct messages to one friend are each tried again as themselves', async () => {
  const answerA = await (await carried('message a'))('k2')
  const answerB = await pressHeld('message b')
  type('next words')
  await answerA(true)
  const retryA = store.get(dmNoticeAtom)!.retry!
  await answerB(true)
  const retryB = store.get(dmNoticeAtom)!.retry!
  hold = null
  for (const retry of [retryB, retryA]) {
    const before = keys.length
    flushSync(() => retry())
    await until(() => keys.length === before + 1 && idle())
  }
  assert.deepEqual(
    bodies.map((body) => body.text),
    ['message a', 'message b', 'message b', 'message a']
  )
  assert.deepEqual(keys.slice(2), [keys[1], keys[0]])
  assert.equal(box().value, 'next words')
  await drained()
})

test('typing lets go of the direct message in the box, not of another one on its way', async () => {
  const finishA = await carried('message a')
  const answerB = await pressHeld('message b')
  const answerA = await finishA('k3')
  type('')
  type('message b')
  await answerB(true)
  await answerA(false)
  hold = null
  await press()
  assert.equal(bodies[2]!.text, 'message b')
  assert.notEqual(keys[2], keys[0])
  assert.notEqual(keys[2], keys[1])
  await drained()
})

test('a direct message on its way when the account changes keeps its own key', async () => {
  const finishA = await carried('message a')
  const answerB = await pressHeld('message b')
  const answerA = await finishA('k4')
  as('dan')
  await answerA(true)
  await answerB(false)
  hold = null
  as('ann')
  await until(() => box().value !== '')
  assert.equal(box().value, 'message a')
  await press()
  assert.equal(keys[2], keys[1])
  await rest()
  assert.equal(box().value, '')
  await drained()
})

test('two failed direct messages with the same words keep a key each', async () => {
  const answerA = await out('same words')
  type('next words')
  await answerA(true)
  const retryA = store.get(dmNoticeAtom)!.retry!
  type('same words')
  lost = true
  await press()
  lost = false
  flushSync(() => retryA())
  await until(() => keys.length === 3 && idle())
  assert.equal(keys[2], keys[0])
  await press()
  assert.equal(keys[3], keys[1])
  await drained()
})

test('a failed direct message with a voice message added gets a new key, also when set aside', async () => {
  as('ann')
  await tidy()
  await lose()
  uploads.length = 0
  dmAttach('bob').addVoice(new Blob(['voice']), 1000)
  await until(() => uploads.length === 1)
  submit()
  await pass(20)
  as('dan')
  as('ann')
  uploads[0]!.finish('k5')
  await until(() => keys.length === 2)
  assert.equal(bodies.at(-1)!.audio, 'k5')
  assert.notEqual(keys[1], keys[0])
  await drained()
})

test('a direct message that fails after the account changed leaves its key to itself', async () => {
  as('ann')
  await tidy()
  const answerA = await out('same words')
  type('next words')
  await answerA(true)
  const answerB = await pressHeld('same words')
  as('dan')
  await answerB(true)
  hold = null
  as('ann')
  for (const own of [0, 1]) {
    await until(() => box().value === 'same words')
    await press()
    assert.equal(keys.at(-1), keys[own])
  }
  await drained()
})

const goTo = (name: string) => flushSync(() => selectDm(name))
async function uploadingToBob() {
  as('ann')
  goTo('cat')
  type('')
  goTo('bob')
  const upload = await speaking('for bob')
  goTo('cat')
  type('for cat')
  return upload
}

test('a direct message goes to one friend while a file still uploads to another', async () => {
  const upload = await uploadingToBob()
  assert.ok(idle())
  submit()
  await until(() => keys.length === 1 && idle())
  assert.deepEqual(sentOut(), [['cat', 'for cat', null]])
  assert.equal(box().value, '')
  goTo('bob')
  assert.ok(!idle())
  assert.equal(box().value, 'for bob')
  upload.finish('w1')
  await until(() => keys.length === 2 && idle())
  await rest()
  assert.deepEqual(sentOut(), [
    ['cat', 'for cat', null],
    ['bob', 'for bob', 'w1']
  ])
  assert.notEqual(keys[1], keys[0])
  await drained()
})

test('a failed direct message in the box keeps its key when one to another friend goes out first', async () => {
  const upload = await uploadingToBob()
  lost = true
  submit()
  await until(() => keys.length === 1 && idle())
  lost = false
  assert.equal(box().value, 'for cat')
  upload.finish('w-box')
  await until(() => keys.length === 2)
  await rest()
  submit()
  await until(() => keys.length === 3 && idle())
  assert.deepEqual(sentOut().map(([to]) => to), ['cat', 'bob', 'cat'])
  assert.equal(keys[2], keys[0])
  goTo('bob')
  await drained()
})

test('a double enter sends once in each chat, also after a look at another', async () => {
  const upload = await uploadingToBob()
  const answer = holdNext()
  submit()
  submit()
  await until(() => keys.length === 1)
  goTo('bob')
  submit()
  goTo('cat')
  submit()
  assert.ok(!idle())
  await answer(false)
  hold = null
  assert.ok(idle())
  upload.finish('w2')
  await until(() => keys.length === 2)
  await rest()
  assert.deepEqual(sentOut(), [
    ['cat', 'for cat', null],
    ['bob', 'for bob', 'w2']
  ])
  goTo('bob')
  await drained()
})

test('direct messages to two friends that both fail each come back in their own chat', async () => {
  const upload = await uploadingToBob()
  const answer = holdNext()
  submit()
  upload.finish('w3')
  await until(() => keys.length === 2)
  await answer(true)
  hold = null
  await rest()
  assert.equal(box().value, 'for cat')
  goTo('bob')
  await rest()
  assert.equal(box().value, 'for bob')
  assert.equal(voice()?.audio?.id, 'w3')
  await press()
  goTo('cat')
  await press()
  assert.deepEqual(sentOut(), [
    ['cat', 'for cat', null],
    ['bob', 'for bob', 'w3'],
    ['bob', 'for bob', 'w3'],
    ['cat', 'for cat', null]
  ])
  assert.equal(keys[2], keys[1])
  assert.equal(keys[3], keys[0])
  goTo('bob')
  await drained()
})

test('direct messages on their way to two friends stay with their account', async () => {
  const upload = await uploadingToBob()
  const answer = holdNext()
  submit()
  await until(() => keys.length === 1)
  as('eve')
  assert.equal(box().value, '')
  assert.ok(idle())
  upload.finish('w4')
  await answer(true)
  hold = null
  for (const name of ['bob', 'cat']) {
    goTo(name)
    await rest()
    assert.equal(box().value, '')
    assert.ok(idle())
  }
  assert.deepEqual(sentOut(), [['cat', 'for cat', null]])
  as('ann')
  await until(() => box().value === 'for bob')
  assert.equal(voice()?.audio?.id, 'w4')
  goTo('cat')
  await until(() => box().value === 'for cat')
  assert.equal(keys.length, 1)
  type('')
  goTo('bob')
  await drained()
})

test('a direct message on its way keeps the chat busy when that friend changes their name', async () => {
  peers.length = 0
  const answer = await out('for bob')
  flushSync(() => openDm(person('bobby')))
  flushSync(() => store.set(dmMovedAtom, { from: 'bob', to: 'bobby' }))
  assert.ok(!idle())
  await rest()
  assert.equal(box().value, '')
  type('next words')
  submit()
  await pass(20)
  assert.equal(keys.length, 1)
  await answer(false)
  await press()
  assert.deepEqual(peers, ['bob', 'bobby'])
  await rest()
  assert.equal(box().value, '')
  flushSync(() => openDm(person('bob')))
  assert.ok(idle())
  await drained()
})

const catPictures = () => store.get(dmAttach('cat').readyIdsAtom)
const sayRetry = () => store.get(dmNoticeAtom)!.retry!
const tryAgain = (retry = sayRetry()) => flushSync(() => retry())
const watchFocus = () => {
  let count = 0
  const field = probe().field({}).props as unknown as { ref: { current: unknown } }
  field.ref.current = { focus: () => (count += 1) }
  return () => count
}
async function failsBehindCat(...ids: string[]) {
  as('ann')
  await drained()
  peers.length = 0
  const answer = await out('for bob', ...ids)
  goTo('cat')
  type('for cat')
  flushSync(() => store.set(dmAttach('cat').picturesAtom, [picture('cat-photo')]))
  await answer(true)
  hold = null
}
const catKept = () => {
  assert.equal(store.get(dmActiveAtom), 'cat')
  assert.equal(box().value, 'for cat')
  assert.deepEqual(catPictures(), ['cat-photo'])
}
const clearBoth = async () => {
  goTo('cat')
  type('')
  flushSync(() => dmAttach('cat').clear())
  goTo('bob')
  await drained()
}

for (const [what, ids] of [
  ['words', []],
  ['a photo', ['photo']]
] as const) {
  test(`trying again with ${what} from another chat sends the failed one, once, to its own friend`, async () => {
    await failsBehindCat(...ids)
    const retry = sayRetry()
    const focused = watchFocus()
    tryAgain(retry)
    tryAgain(retry)
    assert.equal(focused(), 2, 'the press gives the focus back to the box on screen')
    await until(() => keys.length >= 2)
    await rest()
    assert.equal(focused(), 2, 'the answer does not take it')
    assert.deepEqual(peers, ['bob', 'bob'])
    assert.equal(bodies[1]!.text, 'for bob')
    assert.deepEqual(bodies[1]!.images ?? [], ids)
    assert.equal(keys[1], keys[0])
    catKept()
    goTo('bob')
    assert.equal(box().value, '')
    assert.deepEqual(pictures(), [])
    await clearBoth()
  })
}

test('trying again from another chat keeps the reply', async () => {
  as('ann')
  await drained()
  for (const list of [keys, bodies, peers]) list.length = 0
  const reply = { id: 77, from: 'bob', text: 'a question', at: 1, images: [], reply: null }
  flushSync(() => keepFailed({ turn: 0, who: 'ann', place: 'dm:bob', key: 'reply-key', text: 'an answer', reply, pictures: [], video: null }))
  await until(() => box().value === 'an answer')
  const answer = holdNext()
  submit()
  await until(() => keys.length === 1)
  goTo('cat')
  type('for cat')
  await answer(true)
  hold = null
  tryAgain()
  await until(() => keys.length === 2)
  await rest()
  assert.deepEqual(peers, ['bob', 'bob'])
  assert.deepEqual(keys, ['reply-key', 'reply-key'])
  assert.equal(bodies[1]!.text, 'an answer')
  assert.deepEqual(bodies.map((body) => body.reply), [77, 77])
  assert.equal(box().value, 'for cat')
  await clearBoth()
})

test('a direct message set aside and back in its box is tried again as itself from another chat', async () => {
  as('ann')
  await drained()
  peers.length = 0
  const answer = await out('for bob', 'photo')
  type('next words')
  await answer(true)
  hold = null
  const retry = sayRetry()
  type('')
  await until(() => box().value === 'for bob')
  goTo('cat')
  type('for cat')
  flushSync(() => store.set(dmAttach('cat').picturesAtom, [picture('cat-photo')]))
  tryAgain(retry)
  await until(() => keys.length === 2)
  await rest()
  assert.deepEqual(peers, ['bob', 'bob'])
  assert.equal(bodies[1]!.text, 'for bob')
  assert.deepEqual(bodies[1]!.images, ['photo'])
  assert.equal(keys[1], keys[0])
  catKept()
  await clearBoth()
})

test('trying again from another chat can fail and be tried again', async () => {
  await failsBehindCat()
  lost = true
  tryAgain()
  await until(() => keys.length === 2)
  await pass(50)
  lost = false
  tryAgain()
  await until(() => keys.length === 3)
  await rest()
  assert.deepEqual(peers, ['bob', 'bob', 'bob'])
  assert.equal(new Set(keys).size, 1)
  catKept()
  await clearBoth()
})

test('trying again from another chat after switching accounts sends nothing', async () => {
  await failsBehindCat()
  const retry = sayRetry()
  as('fay')
  goTo('cat')
  type('from fay')
  tryAgain(retry)
  await rest()
  assert.equal(keys.length, 1)
  assert.equal(box().value, 'from fay')
  type('')
  as('ann')
  await until(() => box().value === 'for bob')
  await clearBoth()
})

for (const [what, now] of [
  ['added to', 'for bob and more'],
  ['emptied and typed again', 'for bob']
] as const) {
  test(`trying again from another chat sends nothing once the box was ${what}`, async () => {
    as('ann')
    await drained()
    peers.length = 0
    const answer = await out('for bob')
    if (what !== 'added to') type('')
    type(now)
    goTo('cat')
    type('for cat')
    await answer(true)
    hold = null
    tryAgain()
    await rest()
    assert.deepEqual(peers, ['bob'])
    assert.equal(box().value, 'for cat')
    goTo('bob')
    assert.equal(box().value, now)
    await clearBoth()
  })
}

test('trying again from another chat sends the failed one whole after its box was emptied', async () => {
  as('ann')
  await drained()
  peers.length = 0
  const answer = await out('for bob', 'photo')
  type('')
  goTo('cat')
  type('for cat')
  await answer(true)
  hold = null
  tryAgain()
  await until(() => keys.length === 2)
  await rest()
  assert.deepEqual(peers, ['bob', 'bob'])
  assert.equal(bodies[1]!.text, 'for bob')
  assert.deepEqual(bodies[1]!.images, ['photo'])
  assert.equal(keys[1], keys[0])
  assert.equal(box().value, 'for cat')
  await clearBoth()
})

test('trying a refused photo again from another chat says why and sends nothing', async () => {
  await failsBehindCat('photo')
  const retry = sayRetry()
  flushSync(() => dmAttach('bob').markPictures('image refused'))
  tryAgain(retry)
  await rest(50)
  assert.equal(store.get(dmNoticeAtom)?.words, 'image refused')
  assert.deepEqual(peers, ['bob'])
  catKept()
  await clearBoth()
})

test('trying again follows a friend who changed their name', async () => {
  await failsBehindCat()
  const retry = sayRetry()
  flushSync(() => openDm(person('bobby')))
  flushSync(() => store.set(dmMovedAtom, { from: 'bob', to: 'bobby' }))
  goTo('cat')
  tryAgain(retry)
  await until(() => keys.length === 2)
  await rest()
  assert.deepEqual(peers, ['bob', 'bobby'])
  assert.equal(bodies[1]!.text, 'for bob')
  assert.equal(keys[1], keys[0])
  catKept()
  await clearBoth()
})

test('trying again in the chat on screen submits its box', async () => {
  as('ann')
  await drained()
  peers.length = 0
  await (await out('for bob', 'photo'))(true)
  tryAgain()
  await until(() => keys.length === 2 && idle())
  assert.deepEqual(peers, ['bob', 'bob'])
  assert.deepEqual(bodies[1]!.images, ['photo'])
  assert.equal(keys[1], keys[0])
  assert.equal(box().value, '')
  await drained()
})

const FROM = ['the same chat', 'another chat'] as const
type From = (typeof FROM)[number]
const turn = (state: 'ready' | 'locked' | 'off' | 'unsupported' | 'hidden') => flushSync(() => store.set(shieldStateAtom, state))
const shieldBob = (on = true) =>
  flushSync(() => {
    if (on) secret.add('bob')
    else secret.delete('bob')
    const threads = store.get(dmThreadsAtom)
    store.set(dmThreadsAtom, { ...threads, bob: { ...threads.bob!, shield: on ? SHIELD : { ...SHIELD, on: false }, keys: KEYS as never } })
  })
async function shielded(state: 'ready' | 'locked' | 'off' | 'unsupported') {
  as('ann')
  flushSync(() => store.set(shieldConfigAtom, { enabled: { keys: true, dms: true, media: true, link: true }, allowed: true } as never))
  turn(state)
  await until(() => !!store.get(dmThreadsAtom).bob?.loaded)
  shieldBob()
  for (const list of [keys, bodies, peers, sealedKeys, sealedOut, sealedParts, presses, seals]) list.length = 0
  flushSync(() => {
    store.set(dmPromptAtom, {})
    store.set(unlockSheetAtom, false)
    store.set(dmNoticeAtom, null)
  })
}
async function unshielded() {
  goTo('cat')
  type('')
  goTo('bob')
  shieldBob(false)
  flushSync(() => store.set(unlockSheetAtom, false))
  await drained()
  turn('hidden')
}
async function failsSealed(text: string) {
  type(text)
  lost = true
  await press()
  lost = false
  assert.equal(sealedKeys.length, 1)
}
const lookFrom = (from: From) => {
  if (from === 'the same chat') return
  goTo('cat')
  type('for cat')
}
const stays = (text: string, prompt = 'unlock') => {
  assert.deepEqual(bodies, [])
  assert.equal(store.get(dmNoticeAtom)?.words, 'unlock private messages first')
  assert.equal(store.get(dmPromptAtom).bob, prompt)
  assert.equal(store.get(unlockSheetAtom), prompt === 'unlock')
  goTo('bob')
  assert.equal(box().value, text)
}
const held = async () => {
  await until(() => store.get(dmNoticeAtom)?.words === 'unlock private messages first' && !!store.get(dmNoticeAtom)?.retry)
}
const bobsAside = () => store.get(failedLinesAtom).flatMap((line) => (line.who === 'ann' && line.place === 'dm:bob' ? [[line.text, line.key]] : []))
const freshNotice = () => flushSync(() => store.set(dmNoticeAtom, null))
const seat = (from: From) => {
  if (from === 'another chat') assert.equal(box().value, 'for cat')
  goTo('bob')
  assert.equal(box().value, '')
}

for (const from of FROM) {
  for (const state of ['locked', 'off'] as const) {
    test(`trying again from ${from} keeps a direct message that waited (${state})`, async () => {
      await shielded(state)
      flushSync(() => store.set(dmThreadsAtom, {}))
      type('held words')
      submit()
      await held()
      assert.equal(keys.length, 0)
      let retry = sayRetry()
      lookFrom(from)
      for (let i = 0; i < 2; i += 1) {
        freshNotice()
        flushSync(() => store.set(unlockSheetAtom, false))
        tryAgain(retry)
        await held()
        retry = sayRetry()
      }
      stays('held words', state === 'off' ? 'setup' : 'unlock')
      lookFrom(from)
      turn('ready')
      tryAgain(retry)
      tryAgain(retry)
      await until(() => sealedOut.length > 0)
      await rest(50)
      assert.deepEqual(sealedOut.map(([name, text]) => [name, text]), [['bob', 'held words']])
      assert.deepEqual(bodies, [])
      seat(from)
      await unshielded()
    })
  }

  test(`trying again from ${from} keeps to how the direct message was first sent`, async () => {
    await shielded('ready')
    await failsSealed('first words')
    const retry = sayRetry()
    lookFrom(from)
    turn('locked')
    freshNotice()
    tryAgain(retry)
    await held()
    const again = sayRetry()
    stays('first words')
    lookFrom(from)
    turn('ready')
    tryAgain(again)
    await until(() => sealedOut.length === 2)
    await rest(50)
    assert.equal(sealedOut.length, 2)
    assert.equal(sealedKeys[1], sealedKeys[0])
    assert.deepEqual(bodies, [])
    seat(from)
    await unshielded()
  })

  test(`trying again from ${from} keeps to how a direct message set aside was first sent`, async () => {
    await shielded('ready')
    const reply = { id: 77, from: 'bob', text: 'a question', at: 1, images: [], reply: null }
    flushSync(() => keepFailed({ turn: 0, who: 'ann', place: 'dm:bob', key: 'own-key', text: 'an answer', reply, pictures: [], video: null }))
    await until(() => box().value === 'an answer')
    const answer = holdNext()
    submit()
    await until(() => keys.length === 1)
    type('next words')
    await answer(true)
    hold = null
    const retry = sayRetry()
    assert.deepEqual(bobsAside(), [['an answer', 'own-key']])
    lookFrom(from)
    turn('locked')
    freshNotice()
    tryAgain(retry)
    await held()
    const again = sayRetry()
    stays('next words')
    assert.deepEqual(bobsAside(), [['an answer', 'own-key']])
    lookFrom(from)
    turn('ready')
    tryAgain(again)
    await until(() => sealedOut.length === 2)
    await rest(50)
    assert.deepEqual(sealedOut, [
      ['bob', 'an answer', 77, 'own-key'],
      ['bob', 'an answer', 77, 'own-key']
    ])
    assert.deepEqual(bodies, [])
    goTo('bob')
    assert.equal(box().value, 'next words')
    await unshielded()
  })

  test(`trying again from ${from} keeps to how the direct message was pressed`, async () => {
    await shielded('locked')
    type('on purpose')
    lost = true
    await press()
    lost = false
    const retry = sayRetry()
    lookFrom(from)
    tryAgain(retry)
    await until(() => keys.length === 2)
    await rest(50)
    assert.deepEqual(bodies.map((body) => [body.text, body.kind]), [
      ['on purpose', 'plain'],
      ['on purpose', 'plain']
    ])
    assert.equal(keys[1], keys[0])
    assert.deepEqual(sealedOut, [])
    seat(from)
    await unshielded()
  })

  test(`trying again from ${from} sends an ordinary direct message as its chat is now`, async () => {
    await shielded('locked')
    shieldBob(false)
    type('ordinary')
    lost = true
    await press()
    lost = false
    const retry = sayRetry()
    lookFrom(from)
    shieldBob()
    tryAgain(retry)
    await until(() => keys.length === 2)
    await rest(50)
    assert.deepEqual(bodies.map((body) => [body.text, body.kind]), [
      ['ordinary', undefined],
      ['ordinary', 'plain']
    ])
    seat(from)
    await unshielded()
  })

  test(`trying again from ${from} keeps a direct message whose file was removed while it waited`, async () => {
    await shielded('ready')
    dmAttach('bob').addVoice(new Blob(['voice']), 1000)
    type('only words')
    await until(() => seals.length === 1)
    submit()
    await pass(20)
    lookFrom(from)
    turn('locked')
    flushSync(() => dmAttach('bob').removeVoice())
    seals[0]!({ sealed: 'voice' })
    await held()
    const retry = sayRetry()
    freshNotice()
    tryAgain(retry)
    await held()
    const again = sayRetry()
    stays('only words')
    lookFrom(from)
    turn('ready')
    tryAgain(again)
    await until(() => sealedOut.length === 1)
    await rest(50)
    assert.deepEqual([sealedOut.length, bodies], [1, []])
    seat(from)
    await unshielded()
  })
}

for (const state of ['locked', 'off', 'unsupported'] as const)
  test(`pressing send works while ${state}`, async () => {
    await shielded(state)
    type('on purpose')
    await press()
    assert.deepEqual(bodies.map((body) => [body.text, body.kind]), [['on purpose', 'plain']])
    assert.equal(box().value, '')
    await unshielded()
  })

test('pressing send works for a direct message that waited', async () => {
  await shielded('locked')
  flushSync(() => store.set(dmThreadsAtom, {}))
  type('held words')
  submit()
  await held()
  await press()
  assert.deepEqual(bodies.map((body) => [body.text, body.kind]), [['held words', 'plain']])
  await unshielded()
})

for (const [what, friend, move] of [
  [
    'an account switch',
    'bob',
    async () => {
      as('dan')
      await rest(50)
      as('ann')
      await until(() => !!store.get(dmThreadsAtom).bob?.loaded)
    }
  ],
  [
    'its friend changed their name',
    'bobby',
    async () => {
      secret.add('bobby')
      flushSync(() => openDm(person('bobby')))
      await until(() => !!store.get(dmThreadsAtom).bobby?.loaded)
      flushSync(() => store.set(dmMovedAtom, { from: 'bob', to: 'bobby' }))
    }
  ]
] as const)
  for (const from of FROM)
    test(`trying again from ${from} keeps to how the direct message was first sent after ${what}`, async () => {
      await shielded('ready')
      await failsSealed('first words')
      const retry = sayRetry()
      turn('locked')
      await move()
      await until(() => box().value === 'first words')
      if (from === 'another chat') goTo('cat')
      freshNotice()
      tryAgain(retry)
      await held()
      const again = sayRetry()
      assert.deepEqual(bodies, [])
      assert.equal(store.get(dmPromptAtom)[friend], 'unlock')
      turn('ready')
      tryAgain(again)
      await until(() => sealedOut.length === 2)
      await rest(50)
      assert.deepEqual(sealedOut.map(([name, text]) => [name, text]), [
        ['bob', 'first words'],
        [friend, 'first words']
      ])
      assert.equal(sealedKeys[1], sealedKeys[0])
      assert.deepEqual(bodies, [])
      secret.delete('bobby')
      await unshielded()
    })

test('a private message stopped before sending keeps its words, picture and voice, and says when each press was', async () => {
  await shielded('ready')
  const into = dmAttach('bob')
  flushSync(() => store.set(into.picturesAtom, [{ ...picture('photo'), id: undefined, sealed: 'photo' } as never]))
  into.addVoice(new Blob(['voice']), 1000)
  type('only words')
  await until(() => seals.length === 1)
  const before = nextTurn()
  submit()
  const after = nextTurn()
  lost = true
  seals[0]!('voice')
  await until(() => sealedOut.length === 1 && idle())
  lost = false
  const parts = { images: ['photo'], video: null, audio: 'voice' }
  assert.equal(box().value, 'only words')
  assert.deepEqual([into.pictures().map((one) => one.sealed), into.voice()?.sealed], [['photo'], 'voice'])
  assert.ok(before < presses[0]! && presses[0]! < after, 'the press counts from the press, not from the end of the upload')
  const later = nextTurn()
  tryAgain(sayRetry())
  await until(() => sealedOut.length === 2 && idle())
  assert.ok(presses[1]! > later, 'trying again is a press of its own')
  assert.deepEqual([sealedParts, bodies, sealedKeys[1]], [[parts, parts], [], sealedKeys[0]])
  assert.deepEqual([box().value, into.any()], ['', false])
  await unshielded()
})
