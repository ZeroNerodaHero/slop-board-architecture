import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactElement } from 'react'
import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false',
  '/Face.tsx': 'export const Face = () => null',
  '/ComposerSlot.tsx': `
    import { useEffect } from 'react'
    export function ComposerSlot(props) {
      globalThis.composer = props
      globalThis.phases.push(props.attach.props.voice.recorder.phase)
      useEffect(() => {
        globalThis.panels.push('shown')
        return () => { globalThis.composer = null; globalThis.panels.push('gone') }
      }, [])
      return null
    }`,
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children',
  '/PageFrame.tsx': 'export const PageFrame = ({ children }) => children',
  '/VoicePanel.tsx': 'export const VoicePanel = () => null',
  '/VoiceRoom.tsx': 'export const VoiceRoom = () => null; export const useVoiceView = () => ({ view: null, open: () => undefined })',
  '/PinSheet.tsx': 'export const PinSheet = () => null; export const PinSheetButton = () => null'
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
type FakeNode = Record<string, unknown>
const page: FakeNode = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const nodeOf = (name: string): FakeNode => ({
  nodeType: 1,
  nodeName: name.toUpperCase(),
  tagName: name.toUpperCase(),
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: page,
  style: { setProperty: nothing, removeProperty: nothing },
  children: [],
  parentElement: null,
  dataset: {},
  textContent: '',
  querySelector: () => null,
  querySelectorAll: () => [],
  contains: () => false,
  closest: () => null,
  getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  animate: () => ({ cancel: nothing, finished: Promise.resolve() }),
  ...Object.fromEntries(
    ['scrollTo', 'showModal', 'close', 'focus', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing])
  )
})
page.createElement = nodeOf
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })

const ACCOUNTS: Record<string, string> = { ann: 'id-ann', anna: 'id-ann', bob: 'id-bob' }
let cookie: string | null = 'ann'
let me: 'works' | 'fails' | 'hangs' = 'works'
let meAsks = 0
let roomAsks: { as: string | null; answer: () => void }[] | null = null
const said: { as: unknown; text: unknown; audio: unknown }[] = []
const sockets: Socket[] = []
const phases: string[] = []
const panels: string[] = []
let ids = 0

class Socket {
  readyState = 0
  onopen = nothing as () => void
  onmessage = nothing as (e: { data: string }) => void
  onclose = nothing as (e: { code: number }) => void
  constructor() {
    sockets.push(this)
    setTimeout(() => {
      this.readyState = 1
      this.onopen()
    }, 1)
  }
  hear(frame: object) {
    if (this.readyState === 1) this.onmessage({ data: JSON.stringify(frame) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Record<string, unknown>
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type === 'auth') this.hear({ type: 'authed', ok: true, name: cookie })
    if (frame.type !== 'say') return
    said.push({ as: frame.as, text: frame.text, audio: frame.audio ?? null })
    this.hear({ type: 'ack', rid: frame.rid, id: `${++ids}-0` })
  }
  close() {
    this.readyState = 3
  }
}

const tracks: { live: boolean; stop: () => void }[] = []
let stopTakes = 5
class FakeRecorder {
  static isTypeSupported = () => true
  state = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable = nothing as (e: { data: Blob }) => void
  onstop = nothing as () => void
  onerror = nothing as () => void
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    setTimeout(() => {
      this.ondataavailable({ data: new Blob(['words']) })
      this.onstop()
    }, stopTakes)
  }
}
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'test',
    mediaDevices: {
      getUserMedia: async () => {
        const track = { live: true, stop: () => void (track.live = false) }
        tracks.push(track)
        return { getTracks: () => [track], getAudioTracks: () => [] }
      }
    }
  }
})

const uploads: string[] = []
class Watcher {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}
const kept = new Map<string, string>()
const pageEvents = new EventTarget()
const documentElement = { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }
Object.assign(globalThis, {
  __BUILD__: 'test',
  phases,
  panels,
  window: globalThis,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  location: new URL('http://localhost/g/club'),
  innerHeight: 800,
  WebSocket: Socket,
  MediaRecorder: FakeRecorder,
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  XMLHttpRequest: class {
    upload = {}
    status = 0
    responseText = ''
    onload = nothing
    open = nothing
    setRequestHeader = nothing
    getResponseHeader = () => null
    send() {
      uploads.push(cookie ?? '')
      setTimeout(() => {
        this.status = 201
        this.responseText = JSON.stringify({ id: `voice-${uploads.length}`, duration_ms: 1000 })
        this.onload()
      }, 5)
    }
  },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 1),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: pageEvents.addEventListener.bind(pageEvents),
  removeEventListener: pageEvents.removeEventListener.bind(pageEvents),
  dispatchEvent: pageEvents.dispatchEvent.bind(pageEvents),
  document: { ...page, documentElement, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' }
})

const club = (as: string | null) => ({
  name: 'club',
  title: null,
  slug: 'club',
  badge: 'club',
  color: '#3fb950',
  text_color: null,
  about: '',
  icon: null,
  banner: null,
  members: 1,
  public: true,
  mine: as !== null,
  owner: false,
  perms: {},
  roles: [],
  muted: [],
  pins: {},
  voice: {},
  member_order: 'joined',
  roster_next: null,
  channels: [{ name: 'general', about: '', kind: 'text', home: true, cooldown: 0 }],
  roster: as ? [{ name: as, owner: false, avatar: null, joined: '2026-01-01T00:00:00Z', roles: [] }] : []
})
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  const as = cookie
  if (path === '/api/rt/ticket') return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me') {
    meAsks += 1
    if (me === 'fails') throw new TypeError('Failed to fetch')
    if (me === 'hangs') return new Promise((_, no) => init.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))))
    return Response.json({ id: as && ACCOUNTS[as], name: as, held: [] })
  }
  if (path === '/api/logout') {
    cookie = null
    return Response.json({})
  }
  if (path === '/api/groups/club') {
    if (roomAsks) await new Promise<void>((answer) => roomAsks!.push({ as, answer }))
    return Response.json(club(as))
  }
  if (path === '/api/shield/config') return Response.json({ enabled: { keys: false, passkeys: false, link: false, dms: false, optin: false }, allowed: false })
  if (path === '/api/groups/club/messages') return Response.json({ general: [] })
  return Response.json(/^\/api\/(dms|friends)/.test(path) ? [] : {})
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { followLogin } = await import('../src/infra/atoms/profile-atoms.ts')
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { eventsPhaseAtom, startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { ServerPage } = await import('../src/app/explore/ServerRoom.tsx')
type Recorder = import('../src/shared-components/useVoiceRecorder.ts').VoiceRecorder

interface Probe {
  attach: ReactElement<{ voice: { recorder: Recorder } }>
  field: (slot: object) => ReactElement<{ value: string; 'aria-label': string; onChange: (e: unknown) => void }>
  send: ReactElement<{ children: ReactElement<{ onClick: () => void }> }>
}
const shown = () => (globalThis as unknown as { composer: Probe | null }).composer
const recorder = () => shown()?.attach.props.voice.recorder
const box = () => shown()!.field({}).props
const type = (value: string) => flushSync(() => box().onChange({ target: { value }, currentTarget: { value } }))
const press = () => {
  const click = shown()!.send.props.children.props.onClick
  flushSync(click)
}
const micOn = () => tracks.some((track) => track.live)
const name = () => store.get(auth.meAtom)
const roster = () => store.get(roomAtom)?.roster?.map((one) => one.name)
const settle = (ms = 60) => new Promise((next) => setTimeout(next, ms))
const until = async (done: () => boolean, what = 'waited too long') => {
  for (let i = 0; i < 400 && !done(); i += 1) await settle(10)
  assert.ok(done(), what)
}
const ready = () => store.get(serverChat('club').phaseAtom) === 'open' && !!shown()

const names: unknown[] = []
store.sub(auth.meAtom, () => names.push(name()))
startEvents()
followLogin()
const root = createRoot(nodeOf('div') as unknown as Element)
const show = (what: ReactElement | null) => flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, what)))))
after(() => {
  flushSync(() => root.unmount())
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

async function renameElsewhere() {
  cookie = 'anna'
  await until(() => store.get(eventsPhaseAtom) === 'open' && sockets.at(-1)!.readyState === 1)
  sockets.at(-1)!.hear({ type: 'renamed', name: 'ann', to: 'anna' })
}
function loginElsewhere(next: string | null) {
  cookie = next
  kept.set('login-mark', next ? `${Date.now()}.${Math.random()} 0` : `0 ${Date.now()}.${Math.random()}`)
  pageEvents.dispatchEvent(new Event('storage'))
}
async function record() {
  flushSync(() => recorder()!.start())
  await until(() => recorder()?.phase === 'recording')
  for (const list of [phases, panels, names]) list.length = 0
}

beforeEach(async () => {
  show(null)
  await settle(150)
  cookie = 'ann'
  me = 'works'
  roomAsks = null
  stopTakes = 5
  await auth.askWhoAfresh()
  assert.equal(name(), 'ann')
  show(createElement(ServerPage, { server: 'club' }))
  await until(ready)
  await until(() => roster()?.[0] === 'ann')
  await until(() => store.get(eventsPhaseAtom) === 'open' && sockets.at(-1)!.readyState === 1)
  flushSync(() => recorder()!.cancel())
  type('')
  for (const list of [said, tracks, uploads]) list.length = 0
})

for (const answer of ['works', 'fails', 'hangs'] as const) {
  test(`a recording goes on when the account is renamed elsewhere and "who am I" ${answer}`, async () => {
    type('look')
    await record()
    me = answer
    const asks = meAsks
    await renameElsewhere()
    await until(() => meAsks > asks)
    await settle(150)
    assert.deepEqual([...new Set(phases)], ['recording'])
    assert.deepEqual(panels, [], 'the panel was built again')
    assert.equal(micOn(), true)
    assert.deepEqual(names, ['anna'], 'the page showed another name on the way')
    assert.equal(box()['aria-label'], 'comment as anna')
    assert.equal(box().value, 'look')
    await until(() => roster()?.[0] === 'anna', 'the member list kept the old name')
    me = 'works'
    await until(ready)
    press()
    await until(() => said.length === 1)
    assert.deepEqual(said, [{ as: 'anna', text: 'look', audio: 'voice-1' }])
    await settle()
    assert.equal(micOn(), false)
  })
}

test('a finished recording is still there after a rename elsewhere', async () => {
  await record()
  flushSync(() => recorder()!.stop())
  await until(() => recorder()?.phase === 'stopped')
  phases.length = 0
  await renameElsewhere()
  await settle(150)
  assert.deepEqual([...new Set(phases)], ['stopped'])
  assert.deepEqual(panels, [])
  assert.equal(await recorder()!.clip!.blob.text(), 'words')
})

test('a recording goes on when a new answer brings the new name of the same account', async () => {
  await record()
  cookie = 'anna'
  await auth.reloadMe()
  await settle(150)
  assert.equal(name(), 'anna')
  assert.deepEqual([...new Set(phases)], ['recording'])
  assert.deepEqual(panels, [])
})

test('a voice message sent just before a rename still goes', async () => {
  stopTakes = 60
  await record()
  press()
  await renameElsewhere()
  await until(() => said.length === 1, 'the voice message is lost')
  assert.deepEqual(said, [{ as: 'anna', text: '', audio: 'voice-1' }])
})

test('a group asked for before a rename is asked for again', async () => {
  show(null)
  await settle(150)
  roomAsks = []
  show(createElement(ServerPage, { server: 'club' }))
  await until(() => roomAsks!.length === 1)
  await renameElsewhere()
  await until(() => roomAsks!.length === 2)
  const [first, second] = roomAsks
  roomAsks = null
  second!.answer()
  await settle()
  first!.answer()
  await settle()
  assert.deepEqual(roster(), ['anna'])
})

for (const [how, next] of [
  ['another account signs in elsewhere', 'bob'],
  ['the account signs out elsewhere', null]
] as const)
  for (const answer of ['works', 'fails', 'hangs'] as const) {
    test(`a recording is cancelled when ${how} and "who am I" ${answer}`, async () => {
      await record()
      me = answer
      loginElsewhere(next)
      if (answer !== 'works') {
        await settle(100)
        if (shown()) press()
        await settle(100)
        assert.deepEqual(said.filter((one) => one.as !== 'ann'), [], 'it went out as someone else')
        me = 'works'
        if (answer === 'hangs') return
      }
      await until(() => name() === next)
      await until(() => !!roster() && roster()![0] === (next ?? undefined))
      await until(ready)
      assert.equal(micOn(), false)
      assert.equal(recorder()!.phase, 'idle')
      if (!next) return
      type('hi')
      press()
      await until(() => said.some((one) => one.as === 'bob'))
      await settle()
      assert.deepEqual(said.filter((one) => one.as === 'bob'), [{ as: 'bob', text: 'hi', audio: null }])
    })
  }

test('a recording is cancelled when an answer names another account', async () => {
  await record()
  cookie = 'bob'
  await auth.reloadMe()
  await settle()
  assert.equal(name(), 'bob')
  assert.equal(micOn(), false)
  await until(ready)
  assert.equal(recorder()!.phase, 'idle')
  assert.ok(panels.includes('gone'), 'the panel of the last account stayed')
  await until(() => roster()?.[0] === 'bob')
  cookie = 'ann'
  await auth.reloadMe()
  await until(() => roster()?.[0] === 'ann')
  await until(ready)
  assert.equal(recorder()!.phase, 'idle', 'a cancelled recording came back')
})

test('a recording is cancelled by logging out here', async () => {
  await record()
  await auth.logout()
  await settle()
  assert.equal(name(), null)
  assert.equal(micOn(), false)
  await until(() => !!shown())
  assert.equal(recorder()!.phase, 'idle')
})

test('a renamed account that is not this one changes nothing', async () => {
  await record()
  sockets.at(-1)!.hear({ type: 'renamed', name: 'bob', to: 'bobby' })
  const asks = meAsks
  await settle()
  assert.deepEqual([name(), recorder()!.phase, meAsks], ['ann', 'recording', asks])
})
