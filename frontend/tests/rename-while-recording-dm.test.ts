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
        globalThis.windows.push('shown')
        return () => { globalThis.composer = null; globalThis.windows.push('gone') }
      }, [])
      return null
    }`,
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children',
  '/SwipeDrawer.tsx': 'export const SwipeDrawer = () => null',
  '/Friends.tsx': 'export const Friends = () => null',
  '/PhoneFriends.tsx': 'export const PhoneFriends = () => null'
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
type FakeNode = Record<string, unknown>
const page: FakeNode = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const made: FakeNode[] = []
const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Record<string, unknown> | undefined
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
  }
  made.push(node)
  return node
}
page.createElement = nodeOf
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })

const ACCOUNTS: Record<string, string> = { ann: 'id-ann', anna: 'id-ann', bob: 'id-bob' }
const names: Record<string, string> = {}
const renamedTo: Record<string, string> = { ann: 'anna', ben: 'benny' }
interface Said {
  id: number
  by: string
  with: string
  text: string
  audio?: string | null
}
let lines: Said[] = []
let cookie: string | null = 'ann'
let me: 'works' | 'fails' | 'hangs' = 'works'
let meAsks = 0
let downThreads = false
let threadAsks: { answer: () => void }[] | null = null
let posts: { fail: boolean; answer: () => void }[] | null = null
const letters: { as: unknown; to: string; text: unknown; audio: unknown; reply: unknown; images: unknown; key: string | null }[] = []
const onScreen: unknown[] = []
const sockets: Socket[] = []
const phases: string[] = []
const windows: string[] = []
let ids = 100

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

let holdUploads = false
const uploads: { as: string; finish: () => void }[] = []
class Watcher {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}
const kept = new Map<string, string>()
const pageEvents = new EventTarget()
const documentElement = { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }
Object.assign(globalThis, {
  phases,
  windows,
  window: globalThis,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  location: new URL('http://localhost/'),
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
      const id = `voice-${uploads.length + 1}`
      const finish = () => {
        this.status = 201
        this.responseText = JSON.stringify({ id, duration_ms: 1000 })
        this.onload()
      }
      uploads.push({ as: cookie ?? '', finish })
      if (!holdUploads) setTimeout(finish, 5)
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

const idOf = (name: string) => Object.keys(names).find((id) => names[id] === name || renamedTo[names[id]!] === name || Object.entries(renamedTo).some(([old, now]) => old === name && names[id] === now))
const lineFor = ({ id, by, text, audio }: Said) => ({ id, from: names[by], text, at: 1, images: [], reply: null, reactions: [], ...(audio ? { audio: { id: audio, ms: 1000 } } : {}) })
const between = (mine: string, theirs: string) => lines.filter((one) => (one.by === mine && one.with === theirs) || (one.by === theirs && one.with === mine))
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  const mine = cookie && ACCOUNTS[cookie]!
  if (path === '/api/rt/ticket') return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me') {
    meAsks += 1
    if (me === 'fails') throw new TypeError('Failed to fetch')
    if (me === 'hangs') return new Promise((_, no) => init.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))))
    return Response.json({ id: mine, name: cookie, held: [] })
  }
  if (path === '/api/logout') {
    cookie = null
    return Response.json({})
  }
  if (path === '/api/shield/config') return Response.json({ enabled: { keys: false, passkeys: false, link: false, dms: false, optin: false }, allowed: false })
  if (path === '/api/dms') {
    if (mine !== 'id-ann') return Response.json([])
    return Response.json(['id-ben', 'id-cat'].map((id) => ({ id, name: names[id], avatar: null, verified: false, bio: '', presence: 'offline', unread: 0, last: lineFor(between(mine, id).at(-1)!) })))
  }
  if (path.startsWith('/api/dm/')) {
    if (path.endsWith('/read')) return Response.json({})
    const to = decodeURIComponent(path.split('/')[3]!)
    const theirs = idOf(to)!
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      letters.push({ as: body.as, to, text: body.text, audio: body.audio ?? null, reply: body.reply ?? null, images: body.images ?? [], key: new Headers(init.headers).get('Idempotency-Key') })
      onScreen.push(body.viewing)
      if (ACCOUNTS[String(body.as)] !== mine) return Response.json({ error: 'someone else is signed in' }, { status: 409 })
      const post = { fail: false, answer: nothing as () => void }
      if (posts) await new Promise<void>((answer) => posts!.push(Object.assign(post, { answer })))
      if (post.fail) throw new TypeError('Failed to fetch')
      const line = { id: ++ids, by: mine!, with: theirs, text: String(body.text), audio: body.audio as string | null }
      lines.push(line)
      return Response.json(lineFor(line), { status: 201 })
    }
    if (downThreads) throw new TypeError('Failed to fetch')
    const answer = () => Response.json({ name: names[theirs], friends: true, lines: mine ? between(mine, theirs).map(lineFor) : [] })
    if (!threadAsks) return answer()
    const early = answer()
    await new Promise<void>((done) => threadAsks!.push({ answer: done }))
    return early
  }
  return Response.json(/^\/api\/(friends|following|groups)/.test(path) ? [] : {})
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const dms = await import('../src/infra/atoms/dm-atoms.ts')
const { failedLinesAtom, keepFailed, leftVoicesAtom, nameNow, nextTurn, placeNow } = await import('../src/infra/failed-lines.ts')
const { followLogin } = await import('../src/infra/atoms/profile-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { eventsPhaseAtom, startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx')
const { UserPanel } = await import('../src/shared-components/UserPanel.tsx')
type Recorder = import('../src/shared-components/useVoiceRecorder.ts').VoiceRecorder

interface Probe {
  attach: ReactElement<{ voice: { recorder: Recorder } }>
  field: (slot: object) => ReactElement<{ value: string; 'aria-label': string; onChange: (e: unknown) => void }>
  send: ReactElement<{ children: ReactElement<{ onClick?: () => void }> }>
}
const shown = () => (globalThis as unknown as { composer: Probe | null }).composer
const recorder = () => shown()?.attach.props.voice.recorder
const box = () => shown()!.field({}).props
const type = (value: string) => flushSync(() => box().onChange({ target: { value }, currentTarget: { value } }))
const press = () => {
  const click = shown()!.send.props.children.props.onClick
  if (click) return flushSync(click)
  const form = made.findLast((node) => node.nodeName === 'FORM' && propsOf(node)?.onSubmit)!
  flushSync(() => (propsOf(form)!.onSubmit as (e: unknown) => void)({ preventDefault: nothing }))
}
const micOn = () => tracks.some((track) => track.live)
const name = () => store.get(auth.meAtom)
const friend = () => store.get(dms.dmActiveAtom)
const open = () => store.get(dms.dmOpenAtom)
const thread = (who = 'ben') => store.get(dms.dmThreadsAtom)[who]
const froms = (who = 'ben') => thread(who)?.lines.map((line) => line.from)
const settle = (ms = 60) => new Promise((next) => setTimeout(next, ms))
const until = async (done: () => boolean, what = 'waited too long') => {
  for (let i = 0; i < 400 && !done(); i += 1) await settle(10)
  assert.ok(done(), what)
}
const heard = (frame: object) => sockets.at(-1)!.hear(frame)
const online = () => until(() => store.get(eventsPhaseAtom) === 'open' && sockets.at(-1)!.readyState === 1)

const named: unknown[] = []
store.sub(auth.meAtom, () => named.push(name()))
startEvents()
followLogin()
const root = createRoot(nodeOf('div') as unknown as Element)
const show = (...what: ReactElement[]) => flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, ...what)))))
after(() => {
  flushSync(() => root.unmount())
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

async function renameElsewhere() {
  await online()
  cookie = 'anna'
  names['id-ann'] = 'anna'
  heard({ type: 'renamed', name: 'ann', to: 'anna' })
}
async function friendRenamed() {
  await online()
  names['id-ben'] = 'benny'
  const line = { id: ++ids, by: 'id-ben', with: 'id-ann', text: 'new name' }
  lines.push(line)
  heard({ type: 'dm', ...lineFor(line), to: cookie, from_id: 'id-ben' })
}
function loginElsewhere(next: string | null) {
  cookie = next
  kept.set('login-mark', next ? `${Date.now()}.${Math.random()} 0` : `0 ${Date.now()}.${Math.random()}`)
  pageEvents.dispatchEvent(new Event('storage'))
}
const clear = () => {
  for (const list of [phases, windows, named]) list.length = 0
}
async function record() {
  flushSync(() => recorder()!.start())
  await until(() => recorder()?.phase === 'recording')
  clear()
}
beforeEach(async () => {
  show()
  await settle(150)
  Object.assign(names, { 'id-ann': 'ann', 'id-ben': 'ben', 'id-cat': 'cat', 'id-bob': 'bob' })
  lines = [
    { id: 1, by: 'id-ann', with: 'id-ben', text: 'mine' },
    { id: 2, by: 'id-ben', with: 'id-ann', text: 'theirs' },
    { id: 3, by: 'id-cat', with: 'id-ann', text: 'meow' }
  ]
  cookie = 'ann'
  me = 'works'
  threadAsks = null
  downThreads = false
  posts = null
  holdUploads = false
  stopTakes = 5
  kept.delete('chat-layout')
  store.set(failedLinesAtom, [])
  store.set(leftVoicesAtom, [])
  await auth.askWhoAfresh()
  assert.equal(name(), 'ann')
  show(createElement(UserPanel), createElement(FriendChat))
  await until(() => store.get(dms.dmsAtom).length === 2)
  flushSync(() => dms.openDmWith('ben'))
  await until(() => !!thread()?.loaded && !!shown())
  await online()
  flushSync(() => recorder()!.cancel())
  type('')
  await settle()
  for (const list of [letters, onScreen, tracks, uploads]) list.length = 0
  clear()
})

for (const answer of ['works', 'fails', 'hangs'] as const) {
  test(`a recording for a friend goes on when the account is renamed elsewhere and "who am I" ${answer}`, async () => {
    type('look')
    await record()
    me = answer
    const asks = meAsks
    await renameElsewhere()
    await until(() => meAsks > asks)
    await settle(150)
    assert.equal(open(), true, 'the window closed')
    assert.equal(friend(), 'ben')
    assert.deepEqual([...new Set(phases)], ['recording'])
    assert.deepEqual(windows, [], 'the box was built again')
    assert.equal(micOn(), true)
    assert.deepEqual(named, ['anna'], 'the page showed another name on the way')
    assert.equal(box().value, 'look')
    await until(() => !!thread()?.loaded)
    assert.deepEqual(froms(), ['anna', 'ben'])
    press()
    await until(() => letters.length === 1)
    assert.deepEqual(letters.map((one) => ({ ...one, key: null })), [{ as: 'anna', to: 'ben', text: 'look', audio: 'voice-1', reply: null, images: [], key: null }])
    await until(() => box().value === '')
    assert.equal(micOn(), false)
    await until(() => froms()?.length === 3)
    assert.deepEqual(froms(), ['anna', 'ben', 'anna'])
  })
}

test('a finished recording and the words beside it stay after a rename elsewhere', async () => {
  type('look')
  await record()
  flushSync(() => recorder()!.stop())
  await until(() => recorder()?.phase === 'stopped')
  clear()
  await renameElsewhere()
  await settle(150)
  assert.deepEqual([...new Set(phases)], ['stopped'])
  assert.deepEqual(windows, [])
  assert.equal(await recorder()!.clip!.blob.text(), 'words')
  assert.equal(box().value, 'look')
})

test('a recording for a friend goes on when a new answer brings the new name of the same account', async () => {
  await record()
  cookie = 'anna'
  names['id-ann'] = 'anna'
  await auth.reloadMe()
  await settle(150)
  assert.equal(name(), 'anna')
  assert.equal(open(), true)
  assert.deepEqual([...new Set(phases)], ['recording'])
  assert.deepEqual(windows, [])
})

for (const [when, stops, holds] of [
  ['being stopped to send', 60, false],
  ['uploading', 5, true]
] as const)
  test(`a voice message for a friend still ${when} at a rename elsewhere goes`, async () => {
    stopTakes = stops
    holdUploads = holds
    type('look')
    await record()
    press()
    if (holds) await until(() => uploads.length === 1)
    await renameElsewhere()
    await settle(150)
    if (holds) uploads[0]!.finish()
    await until(() => letters.length === 1, 'the voice message is lost')
    assert.deepEqual([letters[0]!.as, letters[0]!.to, letters[0]!.text, letters[0]!.audio], ['anna', 'ben', 'look', 'voice-1'])
    await until(() => froms()?.length === 3)
    await settle()
    assert.equal(box().value, '')
    assert.equal(letters.length, 1)
  })

test('a direct message on its way at a rename elsewhere shows once, under the new name', async () => {
  posts = []
  type('hi')
  press()
  await until(() => posts!.length === 1)
  await renameElsewhere()
  await until(() => !!thread()?.loaded)
  posts[0]!.answer()
  posts = null
  await until(() => froms()?.length === 3)
  await settle()
  assert.deepEqual(froms(), ['anna', 'ben', 'anna'])
  assert.equal(box().value, '')
  assert.equal(letters.length, 1)
})

for (const when of ['before', 'after'] as const)
  test(`a direct message that failed ${when} a rename elsewhere keeps its key`, async () => {
    posts = []
    type('hi')
    press()
    await until(() => posts!.length === 1)
    if (when === 'after') await renameElsewhere()
    posts[0]!.fail = true
    posts[0]!.answer()
    posts = null
    await settle()
    if (when === 'before') await renameElsewhere()
    await until(() => !!thread()?.loaded && name() === 'anna')
    await settle(1000)
    assert.equal(box().value, 'hi')
    press()
    await until(() => letters.length === 2)
    assert.deepEqual([letters[1]!.as, letters[1]!.text], ['anna', 'hi'])
    assert.equal(letters[1]!.key, letters[0]!.key, 'the second try could post it twice')
  })

test('a recording beside a failed message with a reply goes on, and nothing beside it is lost', async () => {
  const quoted = { id: 2, from: 'ben', text: 'theirs', at: 1, images: [], reply: null }
  flushSync(() => keepFailed({ turn: nextTurn(), who: 'ann', place: 'dm:ben', key: 'reply-key', text: 'an answer', reply: quoted, pictures: [], video: null }))
  await until(() => box().value === 'an answer')
  await record()
  await renameElsewhere()
  await settle(150)
  assert.equal(box().value, 'an answer')
  assert.deepEqual([...new Set(phases)], ['recording'])
  flushSync(() => recorder()!.cancel())
  press()
  await until(() => letters.length === 1)
  assert.deepEqual(letters, [{ as: 'anna', to: 'ben', text: 'an answer', audio: null, reply: 2, images: [], key: 'reply-key' }])
})

test('a chat asked for before a rename elsewhere is asked for again', async () => {
  threadAsks = []
  flushSync(() => dms.selectDm('cat'))
  await until(() => threadAsks!.length === 1)
  await renameElsewhere()
  await settle()
  const asked = threadAsks
  threadAsks = null
  for (const one of asked) one.answer()
  await until(() => !!thread('cat')?.loaded, 'the chat never loaded')
  flushSync(() => dms.selectDm('ben'))
  await until(() => !!thread()?.loaded)
  assert.deepEqual(froms(), ['anna', 'ben'])
})

for (const again of ['works', 'fails'] as const)
  test(`a message waiting for its chat to load at a rename elsewhere ${again === 'works' ? 'goes once' : 'stays when the chat does not load'}`, async () => {
    threadAsks = []
    flushSync(() => dms.selectDm('cat'))
    type('hi')
    press()
    await until(() => threadAsks!.length === 1)
    await settle()
    assert.equal(letters.length, 0)
    await renameElsewhere()
    await settle()
    const asked = threadAsks
    threadAsks = null
    downThreads = again === 'fails'
    for (const one of asked) one.answer()
    if (again === 'works') {
      await until(() => letters.length === 1, 'the message is lost')
      assert.deepEqual([letters[0]!.as, letters[0]!.to, letters[0]!.text], ['anna', 'cat', 'hi'])
      await until(() => box().value === '')
      await until(() => froms('cat')?.length === 2)
      assert.deepEqual(froms('cat'), ['cat', 'anna'])
      return
    }
    await settle(1000)
    assert.equal(letters.length, 0)
    assert.equal(box().value, 'hi')
  })

test('a line that came while the new name was not known yet is there after it', async () => {
  names['id-ann'] = 'anna'
  const line = { id: ++ids, by: 'id-ben', with: 'id-ann', text: 'early' }
  lines.push(line)
  heard({ type: 'dm', ...lineFor(line), to: 'anna', from_id: 'id-ben' })
  assert.equal(thread()!.lines.length, 2)
  await renameElsewhere()
  await until(() => thread()!.lines.length === 3)
  assert.deepEqual(froms(), ['anna', 'ben', 'ben'])
})

test('the window opens again under the new name on the next visit', async () => {
  await renameElsewhere()
  await settle(150)
  const { keptDmWindow } = await import('../src/infra/atoms/chat-layout-atoms.ts')
  assert.deepEqual(keptDmWindow('anna'), { me: 'anna', open: true, active: 'ben' })
  assert.equal(keptDmWindow('ann'), null)
})

test('a recording and the words beside it go on when that friend is renamed', async () => {
  type('look')
  await record()
  await friendRenamed()
  await settle(1000)
  assert.equal(friend(), 'benny')
  assert.equal(open(), true)
  assert.deepEqual([...new Set(phases)], ['recording'])
  assert.deepEqual(windows, [])
  assert.equal(box().value, 'look')
  press()
  await until(() => letters.length === 1)
  assert.deepEqual([letters[0]!.to, letters[0]!.text, letters[0]!.audio], ['benny', 'look', 'voice-1'])
  await settle()
  assert.equal(box().value, '')
})

for (const [when, stops, holds] of [
  ['being stopped to send', 60, false],
  ['uploading', 5, true]
] as const)
  test(`a voice message still ${when} goes when that friend is renamed`, async () => {
    stopTakes = stops
    holdUploads = holds
    type('look')
    await record()
    press()
    if (holds) await until(() => uploads.length === 1)
    await friendRenamed()
    await settle(150)
    if (holds) uploads[0]!.finish()
    await until(() => letters.length === 1, 'the voice message is lost')
    assert.deepEqual([letters[0]!.to, letters[0]!.text, letters[0]!.audio], ['benny', 'look', 'voice-1'])
    await until(() => froms('benny')?.length === 4)
    await settle(1000)
    assert.equal(box().value, '')
    assert.equal(letters.length, 1)
    assert.equal(thread('ben'), undefined)
  })

for (const loading of [true, false])
  test(`a voice message in the box that is ${loading ? 'still uploading' : 'up'} stays when that friend is renamed`, async () => {
    holdUploads = true
    flushSync(() => dms.dmAttach('ben').addVoice(new Blob(['kept']), 1000))
    type('look')
    if (!loading) uploads[0]!.finish()
    await settle()
    await friendRenamed()
    await settle(1000)
    if (loading) uploads[0]!.finish()
    await settle()
    assert.equal(box().value, 'look')
    assert.equal(uploads.length, 1)
    press()
    await until(() => letters.length === 1)
    assert.deepEqual([letters[0]!.to, letters[0]!.text, letters[0]!.audio], ['benny', 'look', 'voice-1'])
  })

test('words typed while a message is on its way stay when that friend is renamed', async () => {
  posts = []
  type('hi')
  press()
  await until(() => posts!.length === 1)
  type('hi there')
  await friendRenamed()
  await settle(150)
  assert.equal(box().value, 'there')
  posts[0]!.answer()
  posts = null
  await settle(1000)
  assert.equal(box().value, 'there')
  assert.deepEqual(store.get(failedLinesAtom), [])
  assert.equal(letters.length, 1)
})

test('words for a friend wait when the chat of the new name already has some', async () => {
  dms.openDm({ id: 'id-other', name: 'benny', avatar: null, verified: false, bio: '', presence: 'offline' })
  await until(() => friend() === 'benny' && !!thread('benny')?.loaded && box().value === '')
  type('second')
  flushSync(() => dms.selectDm('ben'))
  type('first')
  await friendRenamed()
  await settle(150)
  assert.equal(friend(), 'benny')
  assert.equal(box().value, 'second')
  press()
  await until(() => letters.length === 1)
  await until(() => box().value === 'first', 'the words are lost')
})

test('both renamed at once: the recording goes to the friend as the new name', async () => {
  type('look')
  await record()
  await friendRenamed()
  await renameElsewhere()
  await settle(150)
  assert.deepEqual([...new Set(phases)], ['recording'])
  press()
  await until(() => letters.length === 1)
  assert.deepEqual([letters[0]!.as, letters[0]!.to, letters[0]!.text, letters[0]!.audio], ['anna', 'benny', 'look', 'voice-1'])
})

for (const [how, next] of [
  ['another account signs in elsewhere', 'bob'],
  ['the account signs out elsewhere', null]
] as const)
  for (const answer of ['works', 'fails', 'hangs'] as const)
    test(`a recording for a friend is cancelled when ${how} and "who am I" ${answer}`, async () => {
      type('secret')
      await record()
      threadAsks = []
      flushSync(() => void dms.loadDms())
      me = answer
      loginElsewhere(next)
      if (answer !== 'works') {
        await settle(200)
        if (shown()) press()
        await settle(100)
        assert.deepEqual(letters.filter((one) => one.as !== 'ann'), [], 'it went out as someone else')
        me = 'works'
        if (answer === 'hangs') return
      }
      await until(() => name() === next)
      await settle(150)
      for (const one of threadAsks) one.answer()
      threadAsks = null
      await settle()
      assert.equal(micOn(), false)
      assert.equal(open(), false, 'the window of the last account stayed open')
      assert.deepEqual([store.get(dms.dmsAtom), store.get(dms.dmThreadsAtom), dms.dmAttachPeers().filter(Boolean)], [[], {}, []])
      if (!next) return
      lines.push({ id: ++ids, by: 'id-bob', with: 'id-ben', text: 'from bob' })
      flushSync(() => dms.openDmWith('ben'))
      await until(() => !!thread()?.loaded && !!shown())
      await settle(1000)
      assert.deepEqual(thread()!.lines.map((line) => line.text), ['from bob'])
      assert.equal(recorder()!.phase, 'idle')
      assert.equal(box().value, '')
    })

test('a recording for a friend is cancelled when an answer names another account', async () => {
  await record()
  cookie = 'bob'
  await auth.reloadMe()
  await settle()
  assert.equal(name(), 'bob')
  assert.equal(micOn(), false)
  assert.equal(open(), false)
  cookie = 'ann'
  await auth.reloadMe()
  await until(() => store.get(dms.dmsAtom).length === 2)
  flushSync(() => dms.openDmWith('ben'))
  await until(() => !!thread()?.loaded && !!shown())
  assert.equal(recorder()!.phase, 'idle', 'a cancelled recording came back')
})

test('a recording for a friend is cancelled by logging out here', async () => {
  await record()
  await auth.logout()
  await settle()
  assert.equal(name(), null)
  assert.equal(micOn(), false)
  assert.equal(open(), false)
})

test('a voice message for a friend still uploading waits for its account after a switch', async () => {
  holdUploads = true
  await record()
  press()
  await until(() => uploads.length === 1)
  cookie = 'bob'
  await auth.reloadMe()
  await settle()
  uploads[0]!.finish()
  await settle(150)
  assert.deepEqual(letters, [])
  assert.deepEqual(store.get(failedLinesAtom).map((line) => line.who), ['ann'])
})

const waiting = () => store.get(failedLinesAtom).map(({ who, place, text, voice }) => [who, place, text, voice?.audio?.id ?? null])
const BENNY = 'dm:benny'
async function bothRenamed() {
  await friendRenamed()
  await renameElsewhere()
  await until(() => name() === 'anna' && friend() === 'benny')
  await settle(150)
}
async function bobComes() {
  cookie = 'bob'
  await auth.reloadMe()
  await until(() => name() === 'bob')
  await settle(150)
}

async function nobodyWaits() {
  store.set(failedLinesAtom, [])
  cookie = null
  await auth.reloadMe()
  await until(() => name() === null)
  await settle(150)
  assert.deepEqual([nameNow('ann', 0), placeNow('dm:ben', 0)], ['ann', 'dm:ben'])
}

test('words in the box at a switch wait under both new names', async () => {
  type('look')
  await bothRenamed()
  await bobComes()
  assert.deepEqual(waiting(), [['anna', BENNY, 'look', null]])
  await nobodyWaits()
})

test('a voice message still uploading at a switch waits under both new names', async () => {
  holdUploads = true
  await record()
  press()
  await until(() => uploads.length === 1)
  await bothRenamed()
  await bobComes()
  uploads[0]!.finish()
  await settle(150)
  assert.deepEqual(letters, [])
  assert.deepEqual(waiting(), [['anna', BENNY, '', 'voice-1']])
  await nobodyWaits()
})

test('a message that failed after a rename keeps its key over a switch', async () => {
  await renameElsewhere()
  await until(() => name() === 'anna' && !!thread()?.loaded)
  await settle(150)
  posts = []
  type('once')
  press()
  await until(() => posts!.length === 1)
  Object.assign(posts[0]!, { fail: true }).answer()
  posts = null
  await settle(150)
  await bobComes()
  assert.deepEqual(store.get(failedLinesAtom).map(({ who, key }) => [who, key]), [['anna', letters[0]!.key]])
})

for (const [where, sees, go] of [
  ['its chat still open', true, nothing],
  ['another chat open', false, () => dms.selectDm('cat')],
  ['the chat closed', false, () => dms.hideDms()],
  ['the tab hidden', false, () => void Object.assign(document, { visibilityState: 'hidden' })]
] as const)
  test(`a voice message whose upload ends with ${where} says so`, async () => {
    try {
      holdUploads = true
      await record()
      press()
      await until(() => uploads.length === 1)
      flushSync(go)
      await settle()
      uploads[0]!.finish()
      await until(() => letters.length === 1, 'the voice message is lost')
      assert.deepEqual([letters[0]!.to, letters[0]!.audio, onScreen], ['ben', 'voice-1', [sees]])
      await settle()
    } finally {
      Object.assign(document, { visibilityState: 'visible' })
    }
  })
