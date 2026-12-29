import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, afterEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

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
const LOW = 200
let VIEW = LOW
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
  get clientHeight() {
    return VIEW
  }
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
  blur = nothing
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
  querySelectorAll = (what?: string) => (what === '[data-id]' ? this.all().filter((node) => node.attributes['data-id']) : [])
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
    const height = this.props?.id === LOG ? VIEW : this.offsetHeight
    return { top, bottom: top + height, left: 0, width: 0, height }
  }
}

const LOG = 'friend-chat-log'
const seen = new Set<() => void>()
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: (type: string, run: () => void) => void (type === 'visibilitychange' && seen.add(run)),
  removeEventListener: (_: string, run: () => void) => void seen.delete(run),
  activeElement: null,
  getSelection: () => null
}
page.createElement = (name: string) => new FakeElement(name)
page.createElementNS = (_: string, name: string) => new FakeElement(name)
page.createTextNode = (nodeValue: string) => ({ nodeType: 3, nodeValue, ownerDocument: page })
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
  observe = () => {
    sizes.add(this)
    setTimeout(() => sizes.has(this) && this.run(), 0)
  }
  unobserve = nothing
  disconnect = () => void sizes.delete(this)
}
Object.assign(globalThis, {
  window: globalThis,
  location: new URL('http://localhost/'),
  innerWidth: 1280,
  CSS: { escape: String },
  getComputedStyle: () => ({ rowGap: '0px' }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  innerHeight: 800,
  history: { state: null, pushState: nothing, back: nothing },
  HTMLIFrameElement: class {},
  HTMLElement: FakeElement,
  HTMLInputElement: class {},
  HTMLTextAreaElement: class {},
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
const HOLDS = 200
const NEWEST = 200
const raw = (id: number, peer: string, from = peer) => ({ id, from, to: from === peer ? 'ann' : peer, text: `line ${id}`, at: id * 1_000_000, images: [], reply: null })
let lateOlder: Promise<void> | null = null
let first = -Infinity
let refuses = false
let sealed = false
const olderAsked: string[] = []
let downFrom = Infinity
const newerAsked: number[] = []
const EDGE = 110
let lateNewer: Promise<void> | null = null
let slowSend: Promise<void> | null = null
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://localhost')
  const [, peer, after] = /^\/api\/dm\/(\w+)(\/after)?$/.exec(url.pathname) ?? []
  if (!peer) return Response.json({})
  if (init.method === 'POST') {
    await slowSend
    return Response.json(raw(NEWEST + 50, peer, 'ann'), { status: 201 })
  }
  if (after) {
    const id = Number(url.searchParams.get('id'))
    newerAsked.push(id)
    const fails = id >= downFrom
    if (id >= EDGE) await lateNewer
    if (fails) return Response.json({ error: 'no' }, { status: 503 })
    return Response.json({ lines: Array.from({ length: Math.min(PAGE, NEWEST - id) }, (_, i) => raw(id + 1 + i, peer)) })
  }
  const before = Number(url.searchParams.get('before') ?? NEWEST + 1)
  const fails = refuses
  if (before <= NEWEST) {
    olderAsked.push(`${peer} ${before}`)
    await lateOlder
    if (fails) return Response.json({ error: 'no' }, { status: 503 })
  }
  const ids = Array.from({ length: PAGE }, (_, i) => before - PAGE + i).filter((id) => id >= first)
  return Response.json({ lines: ids.map((id) => ({ ...raw(id, peer), ...(sealed ? { sealed: { mid: `m${id}` } } : {}) })) })
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { append, closeAllDms, dmNoticeAtom, dmsAtom, dmThreadsAtom, hideDms, lineOf, openDm, openDmLine, pickDm, selectDm, showDms } = await import('../src/infra/atoms/dm-atoms.ts')
const { eventsPhaseAtom } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { shieldLocksAtom, shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
const { store } = await import('../src/infra/store.ts')

const pass = async (ms: number, step = 5) => {
  for (let at = 0; at < ms; at += step) {
    mock.timers.tick(step)
    for (let turn = 0; turn < 4; turn += 1) await new Promise((next) => setImmediate(next))
  }
}
const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await pass(10)
  assert.ok(done(), 'timed out')
  await pass(30)
}

interface Composer {
  field: (slot: object) => { props: { ref: { current: unknown }; onChange: (e: unknown) => void } }
}

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
const host = new FakeElement('div')
const person = (name: string) => ({ id: name, name, avatar: null, verified: false, bio: '', presence: 'offline' as const })
store.set(meAtom, 'ann')
const root = createRoot(host as unknown as Element)
flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(FriendChat))))))
after(() => {
  flushSync(() => root.unmount())
  mock.timers.reset()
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
  await pass(20)
  return async (left = false) => {
    lateOlder = null
    go()
    await pass(30)
    await until(() => held('bob') === (left ? PAGE : PAGE * 2))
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
  await land(true)
  atNewest('the next friend, once the older lines were due')
  act(() => selectDm('bob'))
  atNewest('back with the first friend')
})

test('older lines on their way when the chat is hidden leave it at the newest line', async () => {
  for (const landsHidden of [true, false]) {
    await reading()
    const land = await older()
    act(hideDms)
    if (landsHidden) await land(true)
    act(showDms)
    atNewest('opened again')
    if (!landsHidden) await land(true)
    atNewest('once the older lines were due')
  }
})

test('older lines keep the place of someone still reading', async () => {
  await reading()
  const land = await older()
  await land()
  assert.equal(log().scrollTop, 20 + PAGE * ROW)
  assert.equal(said(), 0)
})

test('older lines asked for before a trip to the end are asked for again at the top', async (t) => {
  t.mock.method(performance, 'now', Date.now)
  await reading()
  while (held('bob') < 200) {
    const more = held('bob') + PAGE
    scrollTo(20)
    await until(() => held('bob') === more)
  }
  for (let id = NEWEST + 1; id <= NEWEST + 12; id += 1) arrives('bob', id)
  assert.equal(held('bob'), 212)
  let go = nothing as () => void
  lateOlder = new Promise((done) => (go = done))
  scrollTo(20)
  await pass(20)
  scrollTo(log().scrollHeight)
  await until(() => held('bob') === 200)
  scrollTo(0)
  await pass(20)
  lateOlder = null
  go()
  const ids = () => store.get(dmThreadsAtom).bob!.lines.map((l) => l.id)
  await until(() => ids()[0]! < 13)
  assert.deepEqual(ids(), Array.from({ length: held('bob') }, (_, i) => i - 37), 'no line is missing')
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
  await pass(30)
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
  await pass(10)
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
  VIEW = LOW
  first = -Infinity
  refuses = sealed = false
  lateOlder = lateNewer = null
  downFrom = Infinity
  Object.assign(document, { visibilityState: 'visible' })
  store.set(eventsPhaseAtom, 'off')
  store.set(meAtom, 'ann')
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

test('the message box lets go of the focus before its window goes, and keeps it for the next friend', async () => {
  const composer = () => (globalThis as unknown as { composer: Composer }).composer
  const ways: [string, () => void, boolean][] = [
    ['the window closes', hideDms, true],
    ['back to the list', pickDm, true],
    ['everything closes', closeAllDms, true],
    ['the phone turns', () => void ((globalThis.innerWidth = 390), asked.get(PHONE)?.forEach((run) => run())), true],
    ['the next friend', () => selectDm('cat'), false]
  ]
  for (const [way, leave, lets] of ways) {
    await reading()
    const [box, list] = [new FakeElement('div'), log()]
    let inPlace: boolean | null = null
    box.blur = () => void (inPlace = log() === list)
    composer().field({}).props.ref.current = box
    Object.assign(document, { activeElement: box })
    act(leave)
    Object.assign(document, { activeElement: null })
    assert.equal(inPlace, lets || null, way)
    composer().field({}).props.ref.current = null
    globalThis.innerWidth = 1280
    act(() => asked.get(PHONE)?.forEach((run) => run()))
  }
})

test('a turned phone gives the cursor to the new message box, and only when it was there and nothing else took it', async () => {
  const composer = () => (globalThis as unknown as { composer: Composer }).composer
  const other = new FakeElement('input')
  const turn = (width: number) => act(() => void ((globalThis.innerWidth = width), asked.get(PHONE)?.forEach((run) => run())))
  for (const [way, had, taken, wanted] of [
    ['the cursor was in the box', true, null, ['3 5', 'focus']],
    ['the box was left', false, null, []],
    ['another field took the focus', true, other, []]
  ] as const) {
    await reading()
    const heard: string[] = []
    const box = Object.assign(new FakeElement('div'), {
      selectionStart: 3,
      selectionEnd: 5,
      setSelectionRange: (from: number, to: number) => void heard.push(`${from} ${to}`),
      focus: () => void heard.push('focus'),
      blur: () => void Object.assign(document, { activeElement: taken })
    })
    composer().field({}).props.ref.current = box
    Object.assign(document, { activeElement: had ? box : null })
    turn(390)
    assert.deepEqual(heard, wanted, way)
    Object.assign(document, { activeElement: null })
    composer().field({}).props.ref.current = null
    turn(1280)
    assert.deepEqual(heard, wanted, `${way}, and turned back without a box`)
  }
})

test('the words of the locked line being answered are there again after its chat was cut, and gone once locked', async () => {
  const answering = () => {
    const bar = find('friend-chat-replying')
    return bar && [bar, ...bar.all()].map((node) => node.textContent + node.children.map((child) => (child as unknown as { nodeValue?: string }).nodeValue ?? '').join('')).join(' ')
  }
  await reading()
  scrollTo(log().scrollHeight)
  act(() => {
    store.set(shieldStateAtom, 'ready')
    for (let id = NEWEST + 1; id <= NEWEST + 100; id++) append('bob', { ...lineOf(raw(id, 'bob')), ...(id === NEWEST + 5 ? { text: 'the old secret', sealed: { mid: 'x' }, lock: 'ok' as const } : {}) }, id)
  })
  const row = log().all().find((node) => node.attributes['data-id'] === String(NEWEST + 5))!
  act(() => (row.all().find((node) => String(node.props?.['aria-label']).startsWith('reply'))!.props!.onClick as () => void)())
  assert.match(answering()!, /the old secret/)
  act(hideDms)
  act(showDms)
  assert.equal(held('bob'), PAGE)
  assert.match(answering()!, /the old secret/)
  act(() => store.set(shieldStateAtom, 'locked'))
  assert.doesNotMatch(answering()!, /the old secret/)
  act(() => store.set(shieldStateAtom, 'ready'))
  assert.doesNotMatch(answering()!, /the old secret/)
  act(() => store.set(shieldStateAtom, 'hidden'))
})

const TALL = 1500
const resize = (high: number) => {
  VIEW = high
  log().scrollTop = log().scrollTop
  act(() => sizes.forEach((one) => one.run()))
}
const openTall = async (from = -Infinity, lines = PAGE) => {
  act(closeAllDms)
  olderAsked.length = 0
  first = from
  VIEW = TALL
  act(() => {
    store.set(dmsAtom, [{ ...person('cat'), unread: 0 }])
    openDm(person('bob'))
  })
  await until(() => held('bob') >= lines)
  await pass(120)
}

test('a chat too short for its tall window reads older lines until it can scroll', async () => {
  await openTall()
  assert.equal(held('bob'), PAGE * 2)
  assert.deepEqual(olderAsked, ['bob 151'])
  assert.ok(log().scrollHeight > log().clientHeight)
  atNewest('once the older lines are in')
})

test('a tall window stops at the first line of the chat', async () => {
  await openTall(141)
  assert.equal(held('bob'), 60)
  assert.deepEqual(olderAsked, ['bob 151'])
  await openTall(151)
  assert.equal(held('bob'), PAGE)
  assert.deepEqual(olderAsked, ['bob 151'], 'a chat of one whole page is asked once more')
  resize(TALL + 100)
  await pass(120)
  assert.equal(olderAsked.length, 1)
})

test('a tall window asks for nothing more in a chat of less than a page', async () => {
  await openTall(171, 30)
  assert.equal(held('bob'), 30)
  assert.deepEqual(olderAsked, [])
})

test('a window taller than all the lines a chat holds stops asking', async () => {
  VIEW = TALL
  ROW = 5
  await openTall()
  assert.equal(held('bob'), HOLDS)
  assert.deepEqual(olderAsked, ['bob 151', 'bob 101', 'bob 51'])
})

test('a tall window asks once when older lines fail, and again when its size changes', async () => {
  refuses = true
  lateOlder = new Promise((done) => setTimeout(done, 20))
  await openTall()
  await pass(120)
  assert.equal(held('bob'), PAGE)
  assert.deepEqual(olderAsked, ['bob 151'])
  refuses = false
  resize(TALL + 100)
  await until(() => held('bob') === PAGE * 2)
  assert.deepEqual(olderAsked, ['bob 151', 'bob 151'])
})

test('a tall window leaves a locked chat alone until it is unlocked', async () => {
  sealed = true
  await openTall()
  const lock = (state: 'pending' | 'locked' | 'ok') =>
    act(() => store.set(dmThreadsAtom, { bob: { ...store.get(dmThreadsAtom).bob!, lines: store.get(dmThreadsAtom).bob!.lines.map((line) => ({ ...line, lock: state })) } }))
  for (const state of ['pending', 'locked'] as const) {
    lock(state)
    resize(TALL + 100)
    await pass(120)
    assert.deepEqual(olderAsked, [], state)
  }
  sealed = false
  lock('ok')
  await until(() => held('bob') === PAGE * 2)
  assert.deepEqual(olderAsked, ['bob 151'])
})

test('a window made taller, a phone turned and a chat come back to fill up too', async () => {
  await reading()
  scrollTo(log().scrollHeight)
  olderAsked.length = 0
  resize(TALL)
  await until(() => held('bob') === PAGE * 2)
  atNewest('made taller')
  for (const [leave, back] of [
    [hideDms, showDms],
    [pickDm, () => selectDm('bob')],
    [() => selectDm('cat'), () => selectDm('bob')]
  ] as const) {
    act(leave)
    assert.equal(held('bob'), PAGE)
    act(back)
    await until(() => held('bob') === PAGE * 2)
    atNewest('come back to')
  }
  act(hideDms)
  VIEW = LOW
  act(showDms)
  await pass(120)
  assert.equal(held('bob'), PAGE)
  VIEW = TALL
  await toPhone(20)
  await until(() => held('bob') === PAGE * 2)
  atNewest('turned')
})

test('older lines for a tall window never reach the next account', async () => {
  let go = nothing as () => void
  for (const fails of [false, true]) {
    refuses = fails
    lateOlder = new Promise((done) => (go = done))
    await openTall()
    assert.deepEqual(olderAsked, ['bob 151'])
    act(() => {
      closeAllDms()
      store.set(meAtom, null)
    })
    refuses = false
    first = 191
    act(() => {
      store.set(meAtom, 'eve')
      openDm(person('bob'))
    })
    await until(() => held('bob') === 10)
    go()
    await pass(120)
    assert.equal(held('bob'), 10, 'only what the next account may see')
    assert.equal(store.get(dmNoticeAtom), null)
    assert.deepEqual(olderAsked, ['bob 151'])
    act(() => store.set(meAtom, 'ann'))
  }
})

const OUTAGE = 25_000
const show = (visibilityState: 'visible' | 'hidden') => {
  Object.assign(document, { visibilityState })
  act(() => seen.forEach((run) => run()))
}
const link = (phase: 'open' | 'closed' | 'connecting') => act(() => store.set(eventsPhaseAtom, phase))
const failingAtTheEdge = async (before: () => void) => {
  link('open')
  await reading()
  downFrom = EDGE
  before()
  newerAsked.length = 0
  await openDmLine('bob', 60)
  await until(() => newerAsked.includes(EDGE))
}
const asksAtEdge = () => newerAsked.filter((id) => id === EDGE).length
const readsOn = async (what: string) => {
  await until(() => store.get(dmThreadsAtom).bob!.lines.at(-1)!.id > EDGE)
  assert.equal(store.get(dmThreadsAtom).bob!.lines.at(-1)!.id, EDGE + PAGE, what)
}

test('newer lines that fail are asked for every few seconds while someone looks', async () => {
  await failingAtTheEdge(nothing)
  await pass(OUTAGE, 100)
  assert.ok(asksAtEdge() >= 7, `asked ${asksAtEdge()} times`)
  downFrom = Infinity
  await pass(3200, 100)
  await readsOn('once the server is back')
})

test('a hidden tab asks once for newer lines that fail, and reads on when it is shown', async () => {
  await failingAtTheEdge(() => show('hidden'))
  await pass(OUTAGE, 100)
  assert.equal(asksAtEdge(), 1)
  downFrom = Infinity
  show('visible')
  await pass(20)
  assert.equal(asksAtEdge(), 2, 'at once')
  await readsOn('once it is shown')
})

test('a tab hidden after newer lines failed stops asking', async () => {
  await failingAtTheEdge(nothing)
  show('hidden')
  await pass(OUTAGE, 100)
  assert.equal(asksAtEdge(), 1)
  show('visible')
  await pass(20)
  assert.equal(asksAtEdge(), 2)
  downFrom = Infinity
  await pass(3200, 100)
  await readsOn('shown while the server was still down')
})

test('a tab without a connection asks once for newer lines that fail, and reads on when it is back', async () => {
  await failingAtTheEdge(() => link('closed'))
  await pass(OUTAGE, 100)
  link('connecting')
  await pass(OUTAGE, 100)
  assert.equal(asksAtEdge(), 1)
  downFrom = Infinity
  show('hidden')
  link('open')
  await pass(OUTAGE, 100)
  assert.equal(asksAtEdge(), 1, 'connected but hidden')
  show('visible')
  await readsOn('connected and shown')
})

test('coming back soon after a failure still waits a few seconds between two asks', async () => {
  await failingAtTheEdge(() => show('hidden'))
  show('visible')
  await pass(2000, 100)
  assert.equal(asksAtEdge(), 1)
  downFrom = Infinity
  await pass(1500, 100)
  await readsOn('after the wait')
})

test('newer lines still owed or on their way never reach the next account', async () => {
  for (const onItsWay of [false, true]) {
    let go = nothing as () => void
    await failingAtTheEdge(() => {
      show('hidden')
      if (onItsWay) lateNewer = new Promise((done) => (go = done))
    })
    await pass(100)
    act(() => {
      closeAllDms()
      store.set(meAtom, null)
    })
    first = 191
    act(() => {
      store.set(meAtom, 'eve')
      openDm(person('bob'))
    })
    await until(() => held('bob') === 10)
    act(() => store.set(dmNoticeAtom, null))
    show('visible')
    go()
    await pass(4000, 100)
    assert.equal(held('bob'), 10, 'only what the next account may see')
    assert.equal(asksAtEdge(), 1)
    assert.equal(store.get(dmNoticeAtom), null)
    act(() => store.set(meAtom, 'ann'))
    first = -Infinity
    lateNewer = null
  }
})

const shuts = () =>
  act(() => {
    store.set(shieldStateAtom, 'locked')
    store.set(shieldLocksAtom, (n) => n + 1)
  })

test('a video that plays on out of the list follows the state of its line', async () => {
  const LINK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  const putAway = () => log().all().filter((node) => node.attributes['data-put-away'])
  for (const kept of [true, false]) {
    await reading()
    scrollTo(log().scrollHeight)
    act(() => {
      store.set(shieldStateAtom, 'ready')
      append('bob', { ...lineOf(raw(NEWEST + 1, 'bob')), text: `look ${LINK}`, ...(kept ? {} : { sealed: { mid: 'x' }, lock: 'ok' as const }) }, NEWEST + 1)
    })
    const play = log().all().find((node) => node.attributes['data-embed-play'] !== undefined)!
    act(() => (play.props!.onClick as () => void)())
    act(() => {
      for (let id = NEWEST + 2; id <= NEWEST + 320; id++) append('bob', lineOf(raw(id, 'bob')), id)
    })
    await pass(400)
    assert.ok(store.get(dmThreadsAtom).bob!.lines[0]!.id > NEWEST + 1, 'its line is no longer among the loaded ones')
    const player = () => log().all().find((node) => node.nodeName === 'IFRAME')
    const was = player()
    assert.equal(putAway().length, 1)
    assert.ok(was, 'it plays on')
    shuts()
    assert.equal(putAway().length, kept ? 1 : 0)
    assert.equal(player() === was, kept, kept ? 'the same player goes on' : 'its player goes with the line')
    act(() => store.set(shieldStateAtom, 'hidden'))
  }
})

test('an earlier drawing is let go once the chat has closed', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  sealed = true
  link('open')
  await reading()
  act(() => {
    store.set(shieldStateAtom, 'ready')
    store.set(dmThreadsAtom, { bob: { ...store.get(dmThreadsAtom).bob!, lines: store.get(dmThreadsAtom).bob!.lines.map((line) => ({ ...line, lock: 'ok' as const })) } })
  })
  const before = store.get(dmThreadsAtom).bob!.lines.map((line) => new WeakRef(line))
  act(() => selectDm('cat'))
  await until(() => held('cat') === PAGE)
  act(() => selectDm('bob'))
  link('closed')
  link('open')
  await pass(50)
  shuts()
  act(hideDms)
  for (const phase of ['closed', 'open', 'closed'] as const) link(phase)
  await pass(500)
  gc()
  assert.equal(before.filter((line) => line.deref()).length, 0, 'nothing of it is held')
  act(() => store.set(shieldStateAtom, 'hidden'))
})
