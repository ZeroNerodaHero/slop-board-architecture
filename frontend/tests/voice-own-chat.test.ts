import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactElement, ReactNode } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/Face.tsx': 'export const Face = () => null',
  '/ComposerSlot.tsx': 'export function ComposerSlot(props) { globalThis.composer = props; return null }',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children'
}

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-virtuoso') return { url: 'data:text/javascript,export const Virtuoso = () => null', shortCircuit: true }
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
    style: { setProperty: nothing, removeProperty: nothing },
    children: [],
    parentElement: null,
    scrollTo: nothing,
    dataset: {},
    textContent: '',
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
    animate: () => ({ cancel: nothing, finished: Promise.resolve() }),
    showModal: nothing,
    close: nothing,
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

const said: { to: string; text: unknown; audio: unknown; images: unknown }[] = []
const letters: { to: string; text: unknown; audio: unknown; images: unknown }[] = []
let ids = 0

class Socket {
  readyState = 0
  onopen = nothing as () => void
  onmessage = nothing as (e: { data: string }) => void
  onclose = nothing as (e: { code: number }) => void
  constructor() {
    setTimeout(() => {
      this.readyState = 1
      this.onopen()
    }, 1)
  }
  hear(frame: object) {
    this.onmessage({ data: JSON.stringify(frame) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Record<string, unknown>
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type !== 'say') return
    said.push({ to: String(frame.topic).split('/').at(-1)!, text: frame.text, audio: frame.audio ?? null, images: frame.images ?? [] })
    this.hear({ type: 'ack', rid: frame.rid, id: `${++ids}-0` })
  }
  close() {
    this.readyState = 3
  }
}

interface Track {
  live: boolean
  stop: () => void
}
const tracks: Track[] = []
const recorders: FakeRecorder[] = []
let stopTakes = 5
let askTakes = 0
class FakeRecorder {
  static isTypeSupported = () => true
  state = 'inactive'
  mimeType = 'audio/webm'
  words = ''
  ondataavailable = nothing as (e: { data: Blob }) => void
  onstop = nothing as () => void
  onerror = nothing as () => void
  constructor() {
    recorders.push(this)
  }
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    setTimeout(() => {
      this.ondataavailable({ data: new Blob([this.words]) })
      this.onstop()
    }, stopTakes)
  }
}

const uploads: { body: Blob; finish: (id: string) => void }[] = []
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'test',
    mediaDevices: {
      getUserMedia: async () => {
        await new Promise((next) => setTimeout(next, askTakes))
        const track: Track = { live: true, stop: () => void (track.live = false) }
        tracks.push(track)
        return { getTracks: () => [track], getAudioTracks: () => [] }
      }
    }
  }
})
const documentElement = { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: globalThis,
  location: new URL('http://localhost/'),
  WebSocket: Socket,
  MediaRecorder: FakeRecorder,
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
  XMLHttpRequest: class {
    upload = {}
    status = 0
    responseText = ''
    onload = nothing
    open = nothing
    setRequestHeader = nothing
    getResponseHeader = () => null
    send(body: Blob) {
      const finish = (id: string) => {
        this.status = 201
        this.responseText = JSON.stringify({ id, duration_ms: 1000 })
        this.onload()
      }
      uploads.push({ body, finish })
    }
  },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 1),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: { ...page, documentElement, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = String(input)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path.endsWith('/api/me')) return Response.json({ id: '1', name: 'ann', held: [] })
  if (path.startsWith('/api/dm/') && init.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    letters.push({ to: path.split('/').at(-1)!, text: body.text, audio: body.audio ?? null, images: body.images ?? [] })
    return Response.json({ id: ++ids, from: 'ann', to: letters.at(-1)!.to, text: body.text, at: 1, images: [], reply: null }, { status: 201 })
  }
  return Response.json(path.startsWith('/api/dm') ? { lines: [] } : {})
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx')
const { ChatPanel } = await import('../src/shared-components/ChatPanel.tsx')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmAttach, dmMovedAtom, dmPlace, hideDms, openDm, pickDm, selectDm, showDms } = await import('../src/infra/atoms/dm-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { moveFailed, renameFailed } = await import('../src/infra/failed-lines.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { startRt } = await import('../src/infra/rt/client.ts')
const { store } = await import('../src/infra/store.ts')
type Recorder = import('../src/shared-components/useVoiceRecorder.ts').VoiceRecorder

const settle = (ms = 30) => new Promise((next) => setTimeout(next, ms))
const until = async (done: () => boolean, what = 'waited too long') => {
  for (let i = 0; i < 300 && !done(); i += 1) await settle(10)
  assert.ok(done(), what)
}

interface Probe {
  attach: ReactElement<{ voice: { recorder: Recorder } }>
  field: (slot: object) => ReactElement<{ value: string; onChange: (e: unknown) => void }>
  send: ReactElement<{ children: ReactElement<{ onClick?: () => void }> }>
}
const probe = () => (globalThis as unknown as { composer: Probe }).composer
const recorder = () => probe().attach.props.voice.recorder
const box = () => probe().field({}).props
const type = (value: string) => flushSync(() => box().onChange({ target: { value }, currentTarget: { value } }))
const press = () => {
  const click = probe().send.props.children.props.onClick
  if (click) return flushSync(click)
  const form = made.findLast((node) => node.nodeName === 'FORM' && propsOf(node)?.onSubmit)!
  flushSync(() => (propsOf(form)!.onSubmit as (e: unknown) => void)({ preventDefault: nothing }))
}
const micOn = () => tracks.some((track) => track.live)
const heardIn = async () => (recorder().clip ? await recorder().clip!.blob.text() : null)

async function record(words: string) {
  flushSync(() => recorder().start())
  await until(() => recorder().phase === 'recording')
  recorders.at(-1)!.words = words
}
async function stopped(words: string) {
  await record(words)
  flushSync(() => recorder().stop())
  await until(() => recorder().phase === 'stopped')
}

const root = createRoot(nodeOf('div') as unknown as Element)
const show = (what: ReactNode) => flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, what)))))
const person = (name: string) => ({ id: name, name, avatar: null, verified: false, bio: '', presence: 'offline' as const })
const as = (name: string) => {
  flushSync(() => store.set(meAtom, name))
  flushSync(() => closeAllDms())
  flushSync(() => openDm(person('cat')))
  flushSync(() => openDm(person('ben')))
}
after(() => {
  flushSync(() => root.unmount())
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

store.set(meAtom, 'ann')
startRt()

beforeEach(() => {
  for (const list of [said, letters, uploads, tracks, recorders]) list.length = 0
  stopTakes = 5
  askTakes = 0
})

async function friends() {
  show(null)
  show(createElement(FriendChat))
  as('ann')
  await settle()
}
async function tidy() {
  for (const name of ['ben', 'cat']) {
    flushSync(() => selectDm(name))
    await settle()
    flushSync(() => recorder().cancel())
    type('')
  }
}

for (const when of ['while recording', 'after stopping'] as const) {
  test(`a voice message for one friend is not sent to another when switched ${when}`, async () => {
    await friends()
    if (when === 'while recording') await record('for ben')
    else await stopped('for ben')
    flushSync(() => selectDm('cat'))
    assert.equal(recorder().phase, 'idle', 'the recording shows in the wrong chat')
    await settle()
    assert.equal(micOn(), false, 'the microphone is still on')
    type('hi')
    press()
    await settle()
    for (const upload of uploads) upload.finish('voice')
    await until(() => letters.length === 1)
    assert.deepEqual(letters, [{ to: 'cat', text: 'hi', audio: null, images: [] }])
    flushSync(() => selectDm('ben'))
    await until(() => recorder().phase === 'stopped', 'the recording did not wait with its friend')
    assert.equal(await heardIn(), 'for ben')
    press()
    await until(() => uploads.length === 1)
    uploads[0]!.finish('voice')
    await until(() => letters.length === 2)
    assert.deepEqual(letters[1], { to: 'ben', text: '', audio: 'voice', images: [] })
    await tidy()
  })
}

for (const [how, hide, back] of [
  ['hiding the window', hideDms, showDms],
  ['going back to the list of chats', pickDm, () => selectDm('ben')]
] as const) {
  test(`${how} turns the microphone off and keeps the recording`, async () => {
    await friends()
    await record('half said')
    assert.equal(micOn(), true)
    flushSync(hide)
    await settle()
    assert.equal(micOn(), false)
    flushSync(back)
    await until(() => recorder().phase === 'stopped')
    assert.equal(await heardIn(), 'half said')
    assert.equal(letters.length, 0)
    flushSync(hide)
    flushSync(back)
    assert.equal(await heardIn(), 'half said', 'a finished recording is lost the second time')
    await tidy()
  })
}

test('a microphone allowed after the window was hidden stays off', async () => {
  await friends()
  askTakes = 40
  flushSync(() => recorder().start())
  flushSync(hideDms)
  await until(() => tracks.length === 1)
  await settle()
  assert.equal(micOn(), false)
  flushSync(showDms)
  assert.equal(recorder().phase, 'idle')
  await tidy()
})

test('each friend keeps their own recording', async () => {
  await friends()
  await stopped('for ben')
  flushSync(() => selectDm('cat'))
  await stopped('for cat')
  flushSync(() => selectDm('ben'))
  assert.equal(await heardIn(), 'for ben')
  flushSync(() => selectDm('cat'))
  assert.equal(await heardIn(), 'for cat')
  flushSync(() => recorder().discard())
  flushSync(() => selectDm('ben'))
  flushSync(() => selectDm('cat'))
  assert.equal(recorder().phase, 'idle', 'a discarded recording came back')
  await tidy()
})

for (const [how, leave] of [
  ['switching chats', () => selectDm('cat')],
  ['hiding the window', hideDms]
] as const) {
  test(`a voice message sent just before ${how} still goes to its friend`, async () => {
    await friends()
    stopTakes = 60
    await record('for ben')
    type('look')
    press()
    flushSync(leave)
    await until(() => uploads.length === 1)
    uploads[0]!.finish('voice')
    await until(() => letters.length === 1)
    assert.deepEqual(letters, [{ to: 'ben', text: 'look', audio: 'voice', images: [] }])
    flushSync(showDms)
    await tidy()
  })
}

test('a recording goes on when that friend changes their name', async () => {
  await friends()
  await record('for ben')
  flushSync(() => {
    store.set(dmMovedAtom, { from: 'ben', to: 'benny' })
    moveFailed(dmPlace('ben'), dmPlace('benny'))
    openDm(person('benny'))
  })
  await settle()
  assert.equal(recorder().phase, 'recording')
  flushSync(() => selectDm('cat'))
  await settle()
  flushSync(() => selectDm('benny'))
  await until(() => recorder().phase === 'stopped')
  assert.equal(await heardIn(), 'for ben')
  await tidy()
})

test('a recording left with a friend never shows for another account', async () => {
  await friends()
  await stopped('from ann')
  flushSync(() => selectDm('cat'))
  as('dan')
  await settle()
  assert.equal(recorder().phase, 'idle')
  as('ann')
  await settle()
  assert.equal(await heardIn(), 'from ann')
  flushSync(() => selectDm('cat'))
  renameFailed('ann', 'anna')
  as('anna')
  await settle()
  assert.equal(await heardIn(), 'from ann')
  await tidy()
})

test('a voice message sent just before the account changes is not sent as the next one', async () => {
  await friends()
  stopTakes = 60
  await record('from ann')
  press()
  flushSync(() => selectDm('cat'))
  as('dan')
  await settle(200)
  assert.deepEqual([uploads.length, letters.length], [0, 0])
  as('ann')
  await until(() => recorder().phase === 'stopped')
  assert.equal(await heardIn(), 'from ann')
  await tidy()
})

let groups = 0
async function group() {
  show(null)
  const name = `room-${++groups}`
  const channel = (to: string) => show(createElement(ChatPanel, { name, channel: to }))
  channel('general')
  const room = serverChat(name)
  await until(() => store.get(room.phaseAtom) === 'open')
  room.seedChannels({ general: [], side: [] })
  await settle()
  return { room, channel }
}

for (const when of ['while recording', 'after stopping'] as const) {
  test(`a voice message for one channel is not sent to another when switched ${when}`, async () => {
    const { channel } = await group()
    if (when === 'while recording') await record('for general')
    else await stopped('for general')
    channel('side')
    await settle()
    assert.equal(recorder().phase, 'idle', 'the recording shows in the wrong channel')
    assert.equal(micOn(), false)
    type('hi')
    press()
    await settle()
    for (const upload of uploads) upload.finish('voice')
    await until(() => said.length === 1)
    assert.deepEqual(said, [{ to: 'side', text: 'hi', audio: null, images: [] }])
    channel('general')
    await until(() => recorder().phase === 'stopped')
    assert.equal(await heardIn(), 'for general')
    press()
    await until(() => uploads.length === 1)
    uploads[0]!.finish('voice')
    await until(() => said.length === 2)
    assert.deepEqual(said[1], { to: 'general', text: '', audio: 'voice', images: [] })
  })
}

test('each channel gives back its own words and recording', async () => {
  const { channel } = await group()
  type('general words')
  await stopped('for general')
  channel('side')
  await settle()
  assert.equal(box().value, '')
  type('side words')
  await stopped('for side')
  channel('general')
  await settle()
  assert.deepEqual([box().value, await heardIn()], ['general words', 'for general'])
  channel('side')
  await settle()
  assert.deepEqual([box().value, await heardIn()], ['side words', 'for side'])
})

test('a voice message sent just before a channel switch never lands in the next channel', async () => {
  const { channel } = await group()
  stopTakes = 60
  await record('for general')
  press()
  channel('side')
  await settle(200)
  assert.deepEqual([uploads.length, said.length], [0, 0])
  channel('general')
  await until(() => recorder().phase === 'stopped')
  assert.equal(await heardIn(), 'for general')
})

test('leaving a group turns the microphone off and keeps the recording', async () => {
  const { room } = await group()
  await record('half said')
  show(null)
  await settle(200)
  assert.equal(micOn(), false)
  show(createElement(ChatPanel, { name: room.server, channel: 'general' }))
  await until(() => recorder().phase === 'stopped')
  assert.equal(await heardIn(), 'half said')
})

test('a recording goes on when its channel is renamed', async () => {
  const { room, channel } = await group()
  await record('for general')
  flushSync(() => room.moveChannelLines('general', 'lobby'))
  channel('lobby')
  await settle()
  assert.equal(recorder().phase, 'recording')
  flushSync(() => recorder().cancel())
})

test('pictures attached for one friend stay with that friend', async () => {
  await friends()
  const picture = { key: 'one', file: new File(['x'], 'x.png'), previewUrl: 'blob:one', status: 'ready' as const, id: 'photo' }
  flushSync(() => store.set(dmAttach('ben').picturesAtom, [picture]))
  flushSync(() => selectDm('cat'))
  type('hi')
  press()
  await until(() => letters.length === 1)
  assert.deepEqual(letters, [{ to: 'cat', text: 'hi', audio: null, images: [] }])
  assert.equal(dmAttach('ben').pictures().length, 1)
  dmAttach('ben').take()
  await tidy()
})
