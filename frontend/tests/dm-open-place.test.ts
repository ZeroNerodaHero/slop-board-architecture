import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false',
  '/Face.tsx': 'export const Face = () => null',
  '/ComposerSlot.tsx': 'export function ComposerSlot(props) { globalThis.composer = props; return null }',
  '/ScrollFades.tsx': 'export const ScrollFades = () => null',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children'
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
let ROW = 20
const VIEW = 200
type Props = Record<string, unknown>

class FakeElement {
  [key: string]: unknown
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = { setProperty: nothing, removeProperty: nothing }
  get dataset() {
    return { id: this.attributes['data-id'] }
  }
  textContent = ''
  children: FakeElement[] = []
  parentElement: FakeElement | null = null
  clientHeight = VIEW
  get clientWidth() {
    return globalThis.innerWidth
  }
  get offsetHeight() {
    return ROW
  }
  attributes: Record<string, string> = {}
  scrolled = 0
  nodeName: string
  tagName: string
  ownerDocument: unknown
  constructor(name: string) {
    this.nodeName = this.tagName = name.toUpperCase()
    this.ownerDocument = page
  }
  get props() {
    return this[Object.keys(this).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
  }
  get scrollHeight() {
    return Math.max(VIEW, this.children.length * ROW)
  }
  get scrollTop() {
    return this.scrolled
  }
  set scrollTop(to: number) {
    this.scrolled = Math.min(Math.max(0, to), this.scrollHeight - VIEW)
  }
  scrollTo = ({ top }: { top: number }) => void (this.scrollTop = top)
  setAttribute = (name: string, value: unknown) => void (this.attributes[name] = String(value))
  removeAttribute = (name: string) => void delete this.attributes[name]
  heard: Record<string, (e: unknown) => void> = {}
  addEventListener = (type: string, run: (e: unknown) => void) => void (this.heard[type] = run)
  removeEventListener = nothing
  focus = nothing
  closest = () => null
  matches = () => false
  contains = () => false
  animate = () => ({ cancel: nothing, finished: Promise.resolve() })
  removeChild = (child: FakeElement) => void this.children.splice(this.children.indexOf(child), 1)
  insertBefore = (child: FakeElement, before: FakeElement | null) => {
    if (this.children.includes(child)) this.removeChild(child)
    child.parentElement = this
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child)
  }
  appendChild = (child: FakeElement) => this.insertBefore(child, null)
  all(): FakeElement[] {
    return this.children.flatMap((child) => (child instanceof FakeElement ? [child, ...child.all()] : []))
  }
  querySelectorAll = () => []
  querySelector = (what: string) => {
    const id = /^\[data-id="(\d+)"\]$/.exec(what)?.[1]
    return (id && this.all().find((node) => node.attributes['data-id'] === id)) || null
  }
  get row(): FakeElement | null {
    if (!this.parentElement) return null
    return this.parentElement.props?.id === LOG ? this : this.parentElement.row
  }
  getBoundingClientRect = () => {
    const log = this.row?.parentElement
    const top = log ? log.children.indexOf(this.row!) * ROW - log.scrollTop : 0
    return { top, bottom: top + this.offsetHeight, left: 0, width: 0, height: this.offsetHeight }
  }
}

const LOG = 'friend-chat-log'
const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
page.createElement = (name: string) => new FakeElement(name)
page.createElementNS = (_: string, name: string) => new FakeElement(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })
const watcher = class {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}
const PHONE = '(max-width: 767.98px)'
const asked = new Map<string, Set<() => void>>()
const media = (query: string) => {
  const heard = asked.get(query) ?? new Set()
  asked.set(query, heard)
  return {
    get matches() {
      return query === PHONE && globalThis.innerWidth < 768
    },
    addEventListener: (_: string, run: () => void) => void heard.add(run),
    removeEventListener: (_: string, run: () => void) => void heard.delete(run)
  }
}
const body = new FakeElement('body')
const sizes = new Set<{ run: () => void }>()
class Sizes {
  run: () => void
  constructor(run: () => void) {
    this.run = run
  }
  observe = () => void sizes.add(this)
  unobserve = nothing
  disconnect = () => void sizes.delete(this)
}
Object.assign(globalThis, {
  window: globalThis,
  innerWidth: 1280,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  innerHeight: 800,
  history: { state: null, pushState: nothing, back: nothing },
  HTMLIFrameElement: class {},
  HTMLElement: FakeElement,
  Element: FakeElement,
  MutationObserver: watcher,
  ResizeObserver: Sizes,
  matchMedia: media,
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: {
    ...page,
    documentElement: Object.assign(new FakeElement('html'), { classList: { toggle: nothing, add: nothing, remove: nothing } }),
    body,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    visibilityState: 'visible'
  }
})

const PAGE = 50
const NEWEST = 200
const raw = (id: number, peer: string, from = peer) => ({ id, from, to: from === peer ? 'ann' : peer, text: `line ${id}`, at: id * 1_000_000, images: [], reply: null })
let lateOlder: Promise<void> | null = null
let slowSend: Promise<void> | null = null
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://localhost')
  const peer = /^\/api\/dm\/(\w+)$/.exec(url.pathname)?.[1]
  if (!peer) return Response.json({})
  if (init.method === 'POST') {
    await slowSend
    return Response.json(raw(NEWEST + 50, peer, 'ann'), { status: 201 })
  }
  const before = Number(url.searchParams.get('before') ?? NEWEST + 1)
  if (before <= NEWEST) await lateOlder
  return Response.json({ lines: Array.from({ length: PAGE }, (_, i) => raw(before - PAGE + i, peer)) })
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { append, closeAllDms, dmsAtom, dmThreadsAtom, hideDms, lineOf, openDm, openDmLine, pickDm, selectDm, showDms } = await import('../src/infra/atoms/dm-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await new Promise((next) => setTimeout(next, 10))
  assert.ok(done(), 'timed out')
  await new Promise((next) => setTimeout(next, 30))
}

interface Composer {
  field: (slot: object) => { props: { onChange: (e: unknown) => void } }
}

const host = new FakeElement('div')
const person = (name: string) => ({ id: name, name, avatar: null, verified: false, bio: '', presence: 'offline' as const })
store.set(meAtom, 'ann')
const root = createRoot(host as unknown as Element)
flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(FriendChat))))))
after(() => {
  flushSync(() => root.unmount())
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

const find = (id: string) => [...host.all(), ...body.all()].find((node) => node.props?.id === id)
const log = () => find(LOG)!
const held = (name: string) => store.get(dmThreadsAtom)[name]?.lines.length ?? 0
const act = (run: () => void) => flushSync(run)
const gap = () => log().scrollHeight - log().scrollTop - VIEW
const said = () => Number(find('friend-chat-latest')?.attributes['data-count'] ?? 0)
const scrollTo = (top: number) =>
  act(() => {
    const el = log()
    el.heard.wheel!({ deltaY: -1 })
    el.scrollTop = top
    ;(el.props!.onScroll as (e: unknown) => void)({ currentTarget: el })
  })
const arrives = (peer: string, id: number, from = peer) => act(() => append(peer, lineOf(raw(id, peer, from)), id))
const atNewest = (what: string) => {
  assert.equal(gap(), 0, `${what}: the newest line is in view`)
  assert.equal(said(), 0, `${what}: nothing is counted as new`)
}

async function reading() {
  if (find(LOG)) scrollTo(log().scrollHeight)
  act(closeAllDms)
  act(() => {
    store.set(dmsAtom, [{ ...person('cat'), unread: 0 }])
    openDm(person('bob'))
  })
  await until(() => held('bob') === PAGE)
  atNewest('a chat just opened')
  scrollTo(400)
  assert.equal(log().scrollTop, 400)
}

async function older() {
  let go = nothing as () => void
  lateOlder = new Promise((done) => (go = done))
  scrollTo(20)
  await new Promise((next) => setTimeout(next, 20))
  return async () => {
    lateOlder = null
    go()
    await until(() => held('bob') === PAGE * 2)
  }
}

test('a chat hidden while reading back opens again at its newest line', async () => {
  await reading()
  act(hideDms)
  arrives('bob', NEWEST + 1)
  act(showDms)
  atNewest('opened again')
  arrives('bob', NEWEST + 2)
  atNewest('and it follows the next line')
})

test('a chat left for the list of chats while reading back opens again at its newest line', async () => {
  await reading()
  act(pickDm)
  assert.equal(find(LOG), undefined)
  act(() => selectDm('bob'))
  atNewest('picked again')
})

test('older lines on their way for one friend leave the next friend at the newest line', async () => {
  await reading()
  const land = await older()
  act(() => selectDm('cat'))
  await until(() => held('cat') === PAGE)
  atNewest('the next friend')
  await land()
  atNewest('the next friend, once the older lines are in')
  act(() => selectDm('bob'))
  atNewest('back with the first friend')
})

test('older lines on their way when the chat is hidden leave it at the newest line', async () => {
  for (const landsHidden of [true, false]) {
    await reading()
    const land = await older()
    act(hideDms)
    if (landsHidden) await land()
    act(showDms)
    atNewest('opened again')
    if (!landsHidden) await land()
    atNewest('with the older lines in')
  }
})

test('older lines keep the place of someone still reading', async () => {
  await reading()
  const land = await older()
  await land()
  assert.equal(log().scrollTop, 20 + PAGE * ROW)
  assert.equal(said(), 0)
})

test('a new line leaves the place alone and is counted', async () => {
  await reading()
  arrives('bob', NEWEST + 1)
  assert.equal(log().scrollTop, 400)
  assert.equal(said(), 1)
})

test('a quote jump lands on its line, in a chat opened again too', async () => {
  const middle = (id: number) => (id - (NEWEST - held('bob') + 1)) * ROW - (VIEW - ROW) / 2
  await reading()
  await openDmLine('bob', 120)
  await until(() => held('bob') === PAGE * 2)
  assert.equal(log().scrollTop, middle(120))
  act(hideDms)
  act(showDms)
  atNewest('opened again')
  await openDmLine('bob', 130)
  await until(() => gap() > 0)
  assert.equal(log().scrollTop, middle(130))
})

test('your own line sent before the chat was hidden does not pull you down later', async () => {
  await reading()
  let go = nothing as () => void
  slowSend = new Promise((done) => (go = done))
  act(() => (globalThis as unknown as { composer: Composer }).composer.field({}).props.onChange({ target: { value: 'hi' }, currentTarget: { value: 'hi' } }))
  act(() => (host.all().find((node) => node.nodeName === 'FORM')!.props!.onSubmit as (e: unknown) => void)({ preventDefault: nothing }))
  await new Promise((next) => setTimeout(next, 30))
  act(hideDms)
  act(showDms)
  atNewest('opened again')
  scrollTo(400)
  go()
  await until(() => held('bob') === PAGE + 1)
  assert.equal(log().scrollTop, 400)
})

const scrolls = () => act(() => (log().props!.onScroll as (e: unknown) => void)({ currentTarget: log() }))
const firstShown = () => log().children[Math.floor(log().scrollTop / ROW)]!.attributes['data-id']
const widen = async (width: number, row: number) => {
  globalThis.innerWidth = width
  ROW = row
  log().scrollTop = log().scrollTop
  scrolls()
  act(() => asked.get(PHONE)?.forEach((run) => run()))
  act(() => sizes.forEach((one) => one.run()))
  scrolls()
  await new Promise((next) => setTimeout(next, 10))
}
const crossTo = async (width: number, row: number) => {
  const el = log()
  await widen(width, row)
  assert.notEqual(log(), el, 'the list is drawn anew')
}
const toPhone = (row: number) => crossTo(390, row)
const toDesktop = () => crossTo(1280, 20)
afterEach(() => {
  act(closeAllDms)
  globalThis.innerWidth = 1280
  ROW = 20
  act(() => asked.get(PHONE)?.forEach((run) => run()))
})

test('the line being read stays when the window crosses the phone width and back', async () => {
  await reading()
  const line = firstShown()
  for (const row of [30, 15, 30]) {
    await toPhone(row)
    assert.equal(firstShown(), line, 'on the phone')
    assert.ok(gap() > 0)
    await toDesktop()
    assert.equal(log().scrollTop, 400, 'and back')
  }
  arrives('bob', NEWEST + 1)
  assert.equal(log().scrollTop, 400)
  assert.equal(said(), 1)
})

test('the line being read is found again after a width that showed the newest line too', async () => {
  await reading()
  scrollTo(700)
  await toPhone(10)
  atNewest('all of it fits')
  await toDesktop()
  assert.equal(log().scrollTop, 700)
  await toPhone(10)
  arrives('bob', NEWEST + 1)
  atNewest('a new line on the phone')
  await toDesktop()
  atNewest('back after a new line')
})

test('the line being read stays when the text wraps anew at another phone width', async () => {
  await reading()
  await toPhone(30)
  const line = firstShown()
  for (const [width, row] of [
    [700, 10],
    [390, 30],
    [600, 20],
    [390, 30]
  ] as const) {
    const el = log()
    await widen(width, row)
    assert.equal(log(), el)
    if (row > 10) assert.equal(firstShown(), line, `at ${width}`)
  }
})

test('someone at the newest line stays there when the window crosses the phone width', async () => {
  await reading()
  scrollTo(log().scrollHeight)
  await toPhone(30)
  atNewest('on the phone')
  arrives('bob', NEWEST + 1)
  atNewest('a new line on the phone')
  await toDesktop()
  atNewest('back on the desktop')
})

test('older lines on their way keep the place across the phone width', async () => {
  await reading()
  const land = await older()
  const line = firstShown()
  await toPhone(30)
  assert.equal(firstShown(), line)
  await land()
  assert.equal(firstShown(), line)
  await toDesktop()
  assert.equal(log().scrollTop, 20 + PAGE * ROW)
})
