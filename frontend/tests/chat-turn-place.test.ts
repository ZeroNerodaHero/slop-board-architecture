import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const PROBES: Record<string, string> = {
  '/AttachMenu.tsx': 'export const AttachMenu = () => null',
  '/AttachViews.tsx': 'export const AttachPanel = () => null; export const AttachAdd = () => null; export const VoiceTiles = () => null; export const AttachTile = () => null; export const tileClass = () => ""; export const attachPicked = () => false',
  '/ComposerSlot.tsx': 'export const ComposerSlot = () => null',
  '/Face.tsx': 'export const Face = () => null',
  '/ScrollFades.tsx': 'export const ScrollFades = () => null',
  '/Tooltip.tsx': 'export const TIP_CARD = ""; export const Tooltip = ({ children }) => children'
}

const VIRTUOSO = `
  import { createElement, useEffect, useImperativeHandle, useRef } from 'react'
  export function Virtuoso({ ref, scrollerRef, data, firstItemIndex, initialTopMostItemIndex, itemContent, onScroll, atBottomStateChange }) {
    const box = useRef(null)
    globalThis.nearEnd = atBottomStateChange
    useImperativeHandle(ref, () => ({ scrollToIndex: ({ index, align, offset, behavior }) => { if (offset !== undefined) { globalThis.ended.push(behavior); box.current.scrollTop = offset; return } globalThis.jumps += 1; box.current.scrollTop = index === 'LAST' ? box.current.scrollHeight : (index + globalThis.short) * globalThis.row - (align === 'center' ? (box.current.clientHeight - globalThis.row) / 2 : 0) } }))
    useEffect(() => {
      const { index, align } = initialTopMostItemIndex
      box.current.scrollTop = align === 'end' ? box.current.scrollHeight : index * globalThis.row
      atBottomStateChange(true)
      scrollerRef(box.current)
      return () => scrollerRef(null)
    }, [])
    const rows = data.map((line, i) => createElement('div', { key: line.id }, itemContent(firstItemIndex + i, line)))
    return createElement('div', { ref: box, id: 'scroller', onScroll }, createElement('div', { 'data-testid': 'virtuoso-item-list' }, rows))
  }`

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-virtuoso') return { url: new URL('./virtuoso-probe.tsx', import.meta.url).href, shortCircuit: true }
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    if (url.endsWith('/virtuoso-probe.tsx')) return { format: 'module', source: VIRTUOSO, shortCircuit: true }
    const probe = Object.entries(PROBES).find(([name]) => url.endsWith(name))?.[1]
    if (probe) return { format: 'module', source: probe, shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
const VIEW = 200
const LIST = 'virtuoso-item-list'
const frames = new Map<number, () => void>()
const sizes = new Set<{ run: (seen: { target: unknown }[]) => void; on: Set<unknown> }>()
const asked = new Map<string, Set<() => void>>()
const onWindow: { type: string; run: (e: object) => void }[] = []
let frameId = 0
type Props = Record<string, unknown>

class FakeElement {
  [key: string]: unknown
  nodeType = 1
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = { setProperty: nothing, removeProperty: nothing }
  textContent = ''
  children: FakeElement[] = []
  parentElement: FakeElement | null = null
  clientHeight = VIEW
  attributes: Record<string, string> = {}
  heard: Record<string, ((e: unknown) => void)[]> = {}
  scrolled = 0
  nodeName: string
  tagName: string
  ownerDocument: unknown = page
  constructor(name: string) {
    this.nodeName = this.tagName = name.toUpperCase()
  }
  get dataset() {
    return { id: this.attributes['data-id'] }
  }
  get clientWidth() {
    return globalThis.innerWidth
  }
  get props() {
    return this[Object.keys(this).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
  }
  get lines() {
    return this.children[0]?.children ?? []
  }
  get offsetHeight() {
    return this.getBoundingClientRect().height
  }
  get scrollHeight() {
    return Math.max(VIEW, this.lines.length * globalThis.row + globalThis.opened.by)
  }
  get scrollTop() {
    return this.scrolled
  }
  set scrollTop(to: number) {
    this.scrolled = Math.min(Math.max(0, to), this.scrollHeight - VIEW)
  }
  scrollTo({ top }: { top: number }) {
    this.scrollTop = top
  }
  scrollBy(_: number, by: number) {
    this.scrollTop += by
  }
  getAttribute = (name: string) => this.attributes[name] ?? null
  setAttribute = (name: string, value: unknown) => void (this.attributes[name] = String(value))
  removeAttribute = (name: string) => void delete this.attributes[name]
  addEventListener = (type: string, run: (e: unknown) => void) => void (this.heard[type] ??= []).push(run)
  removeEventListener = (type: string, run: (e: unknown) => void) => void (this.heard[type] = this.heard[type]?.filter((one) => one !== run) ?? [])
  focus = nothing
  closest = (what: string) => (what === '[data-index]' ? this.item : null)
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
  querySelectorAll = (what: string) => (what === '[data-id]' ? this.all().filter((node) => node.attributes['data-id']) : [])
  querySelector = (what: string) => {
    const id = /^\[data-id="(.+)"\]$/.exec(what)?.[1]
    if (what.includes(LIST)) return this.all().find((node) => node.attributes['data-testid'] === LIST) ?? null
    return this.all().find((node) => node.attributes['data-id'] && (what === '[data-id]' || node.attributes['data-id'] === id)) ?? null
  }
  get item(): FakeElement | null {
    if (!this.parentElement) return null
    return this.parentElement.attributes['data-testid'] === LIST ? this : this.parentElement.item
  }
  getBoundingClientRect = () => {
    const list = this.item?.parentElement
    const index = list ? list.children.indexOf(this.item!) : 0
    const top = list ? index * globalThis.row + (index >= globalThis.opened.from ? globalThis.opened.by : 0) - list.parentElement!.scrollTop : 0
    const height = this.attributes.id === 'scroller' ? VIEW : globalThis.row
    return { top, bottom: top + height, left: 0, width: 0, height }
  }
}

declare global {
  var row: number
  var short: number
  var opened: { from: number; by: number }
  var jumps: number
  var ended: string[]
  var nearEnd: (near: boolean) => void
}

class Sizes {
  on = new Set<unknown>()
  run: (seen: { target: unknown }[]) => void
  constructor(run: (seen: { target: unknown }[]) => void) {
    this.run = run
  }
  observe = (el: unknown) => {
    this.on.add(el)
    sizes.add(this)
  }
  unobserve = nothing
  disconnect = () => void sizes.delete(this)
}

const seen = new Set<() => void>()
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: (type: string, run: () => void) => void (type === 'visibilitychange' && seen.add(run)),
  removeEventListener: (_: string, run: () => void) => void seen.delete(run),
  activeElement: null,
  defaultView: globalThis
}
page.createElement = (name: string) => new FakeElement(name)
page.createElementNS = (_: string, name: string) => new FakeElement(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })
Object.assign(globalThis, {
  row: 20,
  short: 0,
  opened: { from: 0, by: 0 },
  jumps: 0,
  ended: [],
  window: globalThis,
  innerWidth: 1280,
  innerHeight: 800,
  CSS: { escape: (text: string) => text },
  location: new URL('http://localhost/groups/cats'),
  requestAnimationFrame: (run: () => void) => (frames.set(++frameId, run), frameId),
  cancelAnimationFrame: (id: number) => frames.delete(id),
  HTMLIFrameElement: class {},
  getComputedStyle: () => ({ transform: 'none' }),
  DOMMatrixReadOnly: class {
    m42 = 0
  },
  HTMLElement: FakeElement,
  Element: FakeElement,
  MutationObserver: class {
    observe = nothing
    disconnect = nothing
  },
  ResizeObserver: Sizes,
  matchMedia: (query: string) => {
    const heard = asked.get(query) ?? new Set()
    asked.set(query, heard)
    return {
      get matches() {
        return query.startsWith('(max-width: 767.98px)') && globalThis.innerWidth < 768
      },
      addEventListener: (_: string, run: () => void) => void heard.add(run),
      removeEventListener: (_: string, run: () => void) => void heard.delete(run)
    }
  },
  addEventListener: (type: string, run: () => void) => void onWindow.push({ type, run }),
  removeEventListener: (type: string, run: () => void) => {
    const at = onWindow.findIndex((one) => one.type === type && one.run === run)
    if (at >= 0) onWindow.splice(at, 1)
  },
  dispatchEvent: nothing,
  document: {
    ...page,
    documentElement: Object.assign(new FakeElement('html'), { classList: { toggle: nothing, add: nothing, remove: nothing } }),
    body: new FakeElement('body'),
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    visibilityState: 'visible'
  }
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15', maxTouchPoints: 0 } })
let older: Promise<unknown[]> = Promise.resolve([])
let history: ((url: URL) => Promise<Response>) | null = null
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input), 'http://localhost')
  return history && url.pathname.startsWith('/chat/') ? history(url) : Response.json({ lines: await older })
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { useIsMobile } = await import('../src/infra/mobile.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { ChatPanel } = await import('../src/shared-components/ChatPanel.tsx' as string)

const COUNT = 60
let clock = 10_000
Object.defineProperty(performance, 'now', { value: () => clock })
mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
const line = (n: number) => ({ id: `${1000 + n}-0`, channel: 'talk', from: 'ann', text: `line ${n}`, at: 1000 + n * 90_000, verified: true, groups: [], avatar: null, image: null, images: [] })
const room = serverChat('cats')
const act = (run: () => void) => flushSync(run)

function Page({ name }: { name: string }) {
  const panel = createElement(ChatPanel, { name, channel: 'talk' })
  return useIsMobile() ? createElement('section', null, panel) : createElement('main', null, panel)
}

const host = new FakeElement('div')
const root = createRoot(host as unknown as Element)
store.set(meAtom, 'bob')
const leave = room.join()
act(() => room.showChannel('talk'))
act(() => room.seedChannels({ talk: Array.from({ length: COUNT }, (_, n) => line(n)) } as never))
const show = (name: string) =>
  act(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(Page, { name }))))))
show('cats')
after(() => {
  act(() => root.unmount())
  leave()
  mock.timers.reset()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

const log = () => host.all().find((node) => node.attributes.id === 'scroller')!
const gap = () => log().scrollHeight - log().scrollTop - VIEW
const firstShown = () => log().querySelectorAll('[data-id]')[Math.floor(log().scrollTop / globalThis.row)]!.attributes['data-id']
const scrolled = () =>
  act(() => {
    ;(log().props!.onScroll as (e: unknown) => void)({ currentTarget: log() })
    log().heard.scroll?.forEach((run) => run({}))
  })
const draw = (count = 12) => {
  for (let i = 0; i < count; i += 1) {
    clock += 16
    const due = [...frames.values()]
    frames.clear()
    act(() => due.forEach((run) => run()))
  }
}
const readAt = (top: number) => {
  clock += 1000
  act(() => log().heard.wheel?.forEach((run) => run({ deltaY: -1 })))
  log().scrollTop = top
  scrolled()
  draw()
  clock += 1000
}
let extra = COUNT
const arrives = () => {
  extra += 1
  act(() => room.seedChannels({ talk: Array.from({ length: 10 }, (_, n) => line(extra - 10 + n)) } as never))
  draw()
}
const turn = (width: number, row: number) => {
  globalThis.innerWidth = width
  globalThis.row = row
  log().scrollTop = log().scrollTop
  scrolled()
  act(() => asked.forEach((heard) => heard.forEach((run) => run())))
  act(() => sizes.forEach((one) => one.run([...one.on].map((target) => ({ target })))))
  draw()
  scrolled()
}
const crossTo = (width: number, row: number) => {
  const was = log()
  turn(width, row)
  assert.notEqual(log(), was, 'the list is drawn anew')
}

beforeEach(() => {
  globalThis.short = 0
  globalThis.opened = { from: 0, by: 0 }
  globalThis.ended = []
  turn(1280, 20)
  act(() => room.resume(false))
  draw()
  scrolled()
  assert.equal(gap(), 0, 'the test starts at the newest line')
})

test('the line being read stays when a phone is turned and turned back', () => {
  readAt(410)
  const line = firstShown()
  for (const row of [30, 15, 30]) {
    crossTo(390, row)
    assert.equal(firstShown(), line, 'on the phone')
    assert.ok(store.get(room.pausedAtom), 'still reading back')
    crossTo(1280, 20)
    assert.equal(log().scrollTop, 410, 'and back')
  }
})

test('lines that arrive on either side of the turn do not move the place', () => {
  readAt(410)
  const line = firstShown()
  crossTo(390, 30)
  arrives()
  assert.equal(firstShown(), line)
  crossTo(1280, 20)
  arrives()
  assert.equal(log().scrollTop, 410)
  assert.equal(store.get(room.behindAtom), 2)
})

test('someone at the newest line stays there', () => {
  crossTo(390, 30)
  assert.equal(gap(), 0)
  arrives()
  assert.equal(gap(), 0)
  crossTo(1280, 20)
  assert.equal(gap(), 0)
  assert.ok(!store.get(room.pausedAtom))
})

test('the place is found again after a width that showed the newest line too', () => {
  readAt(log().scrollHeight - VIEW - 200)
  const top = log().scrollTop
  crossTo(390, 10)
  assert.equal(gap(), 0)
  crossTo(1280, 20)
  assert.equal(log().scrollTop, top)
})

test('the line being read stays when the text wraps anew without a new list', () => {
  readAt(410)
  const line = firstShown()
  const was = log()
  turn(900, 30)
  assert.equal(log(), was)
  assert.equal(firstShown(), line)
  turn(1280, 20)
  assert.equal(log().scrollTop, 410)
})

const tellWindow = (type: string) => onWindow.filter((one) => one.type === type).forEach(({ run }) => run({ type, timeStamp: 0, target: null }))
const middleOf = (n: number) => n * globalThis.row - (VIEW - globalThis.row) / 2
const jumpTo = (n: number) => {
  globalThis.jumps = 0
  act(() => void room.jumpToReply(line(n).id))
}

test('a jump the list leaves short goes on to its line', () => {
  for (const short of [12, -14, 30]) {
    globalThis.short = short
    jumpTo(20)
    draw(20)
    assert.equal(log().scrollTop, middleOf(20), `${short} lines off`)
    assert.ok(store.get(room.pausedAtom), 'reading back')
    act(() => room.resume(false))
    draw()
  }
})

test('a jump to one of the newest lines that is left short goes on to the end', () => {
  jumpTo(20)
  draw(20)
  globalThis.short = -15
  jumpTo(COUNT - 2)
  draw(5)
  act(() => mock.timers.tick(250))
  draw()
  assert.equal(gap(), 0)
  assert.ok(!store.get(room.pausedAtom))
})

test('a jump that lands is not aimed twice', () => {
  jumpTo(20)
  draw(20)
  assert.equal(globalThis.jumps, 1)
  log().scrollTop = middleOf(20) + 60
  draw(20)
  assert.equal(log().scrollTop, middleOf(20) + 60, 'a line still on screen is left alone')
})

const measured = () => act(() => sizes.forEach((one) => one.run([...one.on].map((target) => ({ target })))))
const cardsRest = () => {
  for (let i = 0; i < 12; i += 1) {
    measured()
    draw(1)
  }
}

for (const [when, before, paid] of [
  ['', nothing, VIEW],
  [', also just after a wheel, when it is paid once the wheel rests', () => act(() => log().heard.wheel!.forEach((run) => run({ deltaY: -1 }))), 0]
] as const)
  test(`a jump leaves its line alone while the lines around it keep changing height${when}`, () => {
    const embed = { url: 'https://a.example/', title: 'a page' }
    const talks = room as unknown as { onWire: (msg: object, channel: string) => void }
    before()
    jumpTo(20)
    draw(3)
    for (let i = 0; i < 24; i += 1) {
      act(() => talks.onWire({ type: 'embed', id: line(21).id, embed: i % 2 ? null : embed }, 'talk'))
      globalThis.opened = { from: 20, by: VIEW }
      draw(1)
      assert.equal(log().scrollTop, middleOf(20) + (i ? paid : 0), `turn ${i}`)
    }
    clock += 1000
    cardsRest()
    assert.equal(log().scrollTop, middleOf(20) + VIEW, 'the height that came above is paid once')
    act(() => room.resume(false))
    draw()
  })

const previewsBeforePaint = (before = nothing) => {
  const talks = room as unknown as { onWire: (msg: object, channel: string) => void }
  const comes = (embed: object | null) => act(() => [19, 18, 17].forEach((n) => talks.onWire({ type: 'embed', id: line(n).id, embed }, 'talk')))
  before()
  jumpTo(20)
  for (let i = 0; i < 3; i += 1) {
    draw(1)
    measured()
  }
  const at = log().querySelectorAll('[data-id]').findIndex((row) => row.dataset.id === line(20).id)
  assert.equal(log().scrollTop, middleOf(at), 'the jump is on its line')
  globalThis.opened = { from: at - 10, by: -12 }
  comes({ url: 'https://a.example/', title: 'a page' })
  for (let i = 0; i < 12; i += 1) {
    measured()
    draw(1)
  }
  assert.equal(log().scrollTop, middleOf(at) - 12, 'the lines above came out 12 px lower, the line stays on screen where it was')
  act(() => room.resume(false))
  comes(null)
  draw()
}

test('previews that come before lines just drawn above are painted leave the line of a jump where it was seen', () => previewsBeforePaint())

test('previews that change again after a frame drawn too early leave the line of a jump where it was seen', async () => {
  const talks = room as unknown as { onWire: (msg: object, channel: string) => void }
  const comes = (ids: number[], embed: object | null) => ids.forEach((n) => talks.onWire({ type: 'embed', id: line(n).id, embed }, 'talk'))
  const card = { url: 'https://a.example/', title: 'a page' }
  jumpTo(20)
  for (let i = 0; i < 3; i += 1) {
    draw(1)
    measured()
  }
  assert.equal(log().scrollTop, middleOf(20))
  globalThis.opened = { from: 10, by: -12 }
  comes([19, 18, 17], card)
  measured()
  assert.equal((log().querySelector(LIST)!.style as { transform?: string }).transform, 'translateY(12px)', 'no frame shows the line elsewhere')
  draw(1)
  comes([21], card)
  await new Promise((done) => setImmediate(done))
  for (let i = 0; i < 12; i += 1) {
    measured()
    draw(1)
  }
  assert.equal(log().scrollTop, middleOf(20) - 12, 'the line stays on screen where it was')
  act(() => room.resume(false))
  act(() => comes([21, 19, 18, 17], null))
  draw()
})

test('previews leave the line of a jump where it was seen also when the jump cut off the arrival of older lines', async () => {
  let land: (lines: unknown[]) => void = nothing
  older = new Promise((done) => (land = done))
  Object.assign(room, { noMoreOlder: false })
  const loading = room.loadOlder()
  readAt(400)
  const had = log().lines.length
  land(Array.from({ length: 50 }, (_, n) => line(n - 500)))
  await loading
  for (let turn = 0; turn < 50 && log().lines.length === had; turn += 1) await new Promise((done) => setImmediate(done))
  assert.ok(log().lines.length > had, 'the older lines came')
  previewsBeforePaint(measured)
  act(() => store.set(room.linesAtom, (lines) => lines.slice(50)))
  draw()
  assert.equal(log().lines.length, had)
  older = Promise.resolve([])
})

const CARD = 68
const cardsInTurn = (count: number, each: (scrolled: number, lift: number) => void, from = 0) => {
  const talks = room as unknown as { onWire: (msg: object, channel: string) => void }
  const embed = { url: 'https://a.example/', title: 'a page' }
  for (let i = from; i < from + count; i += 1) {
    act(() => {
      talks.onWire({ type: 'embed', id: line(i % 10).id, embed: i % 20 < 10 ? embed : null }, 'talk')
      globalThis.opened = { from: 10, by: CARD * (i + 1) }
    })
    draw(1)
    measured()
    const lift = Number(/translateY\((-?[\d.]+)px\)/.exec(String((log().querySelector(LIST)!.style as { transform?: string }).transform))?.[1] ?? 0)
    each(log().scrollTop, lift)
  }
}
const cardsGo = () => {
  globalThis.opened = { from: 0, by: 0 }
  act(() => room.resume(false))
  draw()
}

for (const [name, starts] of [
  ['the line of a jump', () => (jumpTo(20), draw())],
  ['the line being read', () => readAt(300)]
] as const)
  test(`previews that open one after another above ${name} are paid as they come, so the list goes on drawing it`, () => {
    starts()
    const from = log().scrollTop
    let most = 0
    cardsInTurn(20, (scrolled, lift) => {
      most = Math.max(most, Math.abs(lift))
      assert.equal(scrolled - lift - from, globalThis.opened.by, 'the line is painted where it was')
    })
    assert.ok(most <= CARD, `the chat owed ${most} px, more than one preview`)
    cardsRest()
    assert.equal(log().scrollTop - from, globalThis.opened.by)
    cardsGo()
  })

for (const by of [-23, 39])
  test(`a chat heard scrolling while its text stands ${by} px off for a moment keeps the line being read in a new width`, () => {
    const talks = room as unknown as { onWire: (msg: object, channel: string) => void }
    const comes = (embed: object | null) => act(() => talks.onWire({ type: 'embed', id: line(5).id, embed }, 'talk'))
    readAt(405)
    comes({ url: 'https://a.example/', title: 'a page' })
    globalThis.opened = { from: 10, by }
    scrolled()
    draw(1)
    globalThis.opened = { from: 0, by: 0 }
    cardsRest()
    assert.equal(log().scrollTop, 405, 'the text is back in its place')
    for (const width of [900, 1280]) {
      turn(width, 20)
      assert.equal(log().scrollTop, 405, `${width} px wide`)
    }
    comes(null)
    cardsGo()
  })

const NEAR_END = 50
const closesNearEnd = (steps: (close: (height: number) => void) => void) => {
  const talks = room as unknown as { onWire: (msg: object, channel: string) => void }
  const comes = (n: number, embed: object | null) => act(() => talks.onWire({ type: 'embed', id: line(n).id, embed }, 'talk'))
  const shown = [0, 1, 2]
  shown.forEach((n) => comes(n, { url: 'https://a.example/', title: 'a page' }))
  globalThis.opened = { from: 5, by: CARD * shown.length }
  log().scrollTop = log().scrollHeight
  scrolled()
  readAt(log().scrollHeight - VIEW - NEAR_END)
  assert.equal(gap(), NEAR_END)
  steps((height) => {
    comes(shown.shift()!, null)
    globalThis.opened = { from: 5, by: globalThis.opened.by - height }
    log().scrollTop = log().scrollTop
  })
  cardsRest()
}

test('previews that close above the screen near the newest line leave the line being read in place', () => {
  closesNearEnd((close) => {
    for (let i = 0; i < 3; i += 1) {
      close(CARD)
      measured()
      draw(1 + i)
    }
  })
  assert.equal(gap(), NEAR_END)
  assert.equal(store.get(room.pausedAtom), true)
  cardsGo()
})

test('a list that corrects itself right after the cut, before anybody looked, leaves the line being read in place', () => {
  closesNearEnd((close) => {
    close(CARD)
    const el = log() as unknown as { steps?: () => void; corrected?: number; scrollTop: number }
    el.steps?.()
    const was = el.scrollTop
    el.scrollTop -= 30
    el.corrected = (el.corrected ?? 0) + el.scrollTop - was
  })
  assert.equal(gap(), NEAR_END)
  cardsGo()
})

test('news of the end that comes of a cut does not pull the chat down, a reader who gets there goes on with it', () => {
  closesNearEnd((close) => {
    close(CARD)
    act(() => globalThis.nearEnd(true))
    assert.equal(store.get(room.pausedAtom), true, 'the cut is no way down')
  })
  act(() => globalThis.nearEnd(false))
  assert.equal(gap(), NEAR_END)
  assert.equal(store.get(room.pausedAtom), true)
  closesNearEnd((close) => {
    close(CARD)
    measured()
    draw(1)
    log().scrollTop = log().scrollHeight
    scrolled()
    act(() => globalThis.nearEnd(true))
  })
  assert.equal(store.get(room.pausedAtom), false)
  cardsGo()
})

const EARLY_PX = 59
const toldTooEarly = () => {
  readAt(log().scrollHeight - VIEW - EARLY_PX)
  assert.equal(gap(), EARLY_PX)
  act(() => globalThis.nearEnd(true))
  draw()
}

test('a list that tells the end too early leaves a chat paused a small turn above it', () => {
  toldTooEarly()
  assert.equal(store.get(room.pausedAtom), true, 'still paused')
  arrives()
  assert.equal(gap(), EARLY_PX + globalThis.row, 'the new line comes below the one being read')
  assert.equal(store.get(room.pausedAtom), true, 'and after a new line')
})

test('a chat told of its end too early goes on with the newest line once the reader gets there', () => {
  const row = new FakeElement('p')
  const ways: Record<string, () => void> = {
    wheel: () => log().heard.wheel!.forEach((run) => run({ deltaY: 100 })),
    key: () => tellWindow('keydown'),
    finger: () => {
      log().heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 40 }] }))
      row.heard.touchend!.forEach((run) => run({ touches: [] }))
      tellWindow('touchend')
    }
  }
  for (const [name, take] of Object.entries(ways)) {
    toldTooEarly()
    act(take)
    log().scrollTop += EARLY_PX - 49
    scrolled()
    assert.equal(store.get(room.pausedAtom), true, `${name}: 49 px are not the end`)
    log().scrollTop = log().scrollHeight
    scrolled()
    assert.equal(store.get(room.pausedAtom), false, name)
    clock += 1000
    arrives()
    assert.equal(gap(), 0, `${name}: the next line is followed`)
  }
  toldTooEarly()
  act(() => room.resume(false))
  draw()
  assert.equal(gap(), 0, 'the button')
  assert.equal(store.get(room.pausedAtom), false, 'the button')
})

test('a chat on its way to the end is not stopped by early news of it', () => {
  globalThis.opened = { from: COUNT - 5, by: EARLY_PX }
  assert.equal(gap(), EARLY_PX)
  act(() => globalThis.nearEnd(true))
  measured()
  draw()
  assert.equal(store.get(room.pausedAtom), false)
  assert.equal(gap(), 0)
})

test('previews that open one after another do not scroll the chat under a finger or a wheel, and are paid once it rests', () => {
  const row = new FakeElement('p')
  const hands = {
    finger: () => log().heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 0 }] })),
    wheel: () => log().heard.wheel!.forEach((run) => run({ deltaY: 1 }))
  }
  for (const [name, take] of Object.entries(hands)) {
    jumpTo(20)
    draw()
    cardsInTurn(3, nothing)
    act(take)
    const { scrollTop } = log()
    cardsInTurn(8, (scrolled) => assert.equal(scrolled, scrollTop, name), 3)
    if (name === 'finger') {
      row.heard.touchend!.forEach((run) => run({ touches: [] }))
      tellWindow('touchend')
    }
    clock += 1000
    cardsRest()
    assert.equal(log().scrollTop - middleOf(20), globalThis.opened.by, name)
    cardsGo()
  }
})

test('a hand on the wheel, a finger, or a key ends the jump where it is', () => {
  const row = new FakeElement('p')
  const hands = {
    wheel: () => log().heard.wheel!.forEach((run) => run({ deltaY: 1 })),
    touchstart: () => log().heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 0 }] })),
    keydown: () => tellWindow('keydown')
  }
  for (const [name, take] of Object.entries(hands)) {
    globalThis.short = 15
    jumpTo(20)
    draw(3)
    const top = log().scrollTop
    act(take)
    draw(200)
    assert.equal(log().scrollTop, top, name)
    if (name === 'touchstart') {
      row.heard.touchend!.forEach((run) => run({ touches: [] }))
      tellWindow('touchend')
    }
    act(() => room.resume(false))
    draw()
  }
})

test('a jump at rest on its line ends what the list still does for it, once', () => {
  jumpTo(20)
  draw(2)
  assert.deepEqual(globalThis.ended, [], 'not at rest yet')
  draw(20)
  assert.deepEqual(globalThis.ended, ['smooth'])
  assert.equal(log().scrollTop, middleOf(20))
  act(() => log().heard.wheel!.forEach((run) => run({ deltaY: -1 })))
  assert.equal(globalThis.ended.length, 1, 'a hand finds nothing left to end')
  act(() => room.resume(false))
  draw()
})

test('a hand before the jump rests ends what the list still does for it, once', () => {
  globalThis.ended.length = 0
  jumpTo(20)
  draw(2)
  assert.deepEqual(globalThis.ended, [], 'no hand, nothing to end')
  const top = log().scrollTop
  act(() => log().heard.wheel!.forEach((run) => run({ deltaY: -1 })))
  assert.deepEqual(globalThis.ended, ['smooth'])
  assert.equal(log().scrollTop, top)
  act(() => log().heard.wheel!.forEach((run) => run({ deltaY: -1 })))
  assert.equal(globalThis.ended.length, 1)
  jumpTo(20)
  draw(20)
  act(() => room.resume(false))
  draw()
  globalThis.ended.length = 0
  act(() => tellWindow('keydown'))
  assert.equal(globalThis.ended.length, 0, 'back at the newest line there is no jump to end')
})

test('a press still held when the jump starts is a hand, the press that asked is not', () => {
  const row = new FakeElement('p')
  const mouse = [() => log().heard.pointerdown!.forEach((run) => run({})), () => tellWindow('pointerup')]
  const finger = [
    () => {
      log().heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 0 }] }))
      tellWindow('pointercancel')
    },
    () => row.heard.touchend!.forEach((run) => run({ touches: [] }))
  ]
  for (const [name, [press, lift]] of Object.entries({ mouse, finger })) {
    globalThis.short = 15
    act(press!)
    jumpTo(20)
    const top = log().scrollTop
    draw(40)
    assert.equal(log().scrollTop, top, `${name} held`)
    act(lift!)
    act(() => room.resume(false))
    draw()
    act(press!)
    act(lift!)
    jumpTo(20)
    draw(40)
    assert.equal(log().scrollTop, middleOf(20), `${name} let go`)
    globalThis.short = 0
    globalThis.ended.length = 0
    act(() => room.resume(false))
    draw()
    act(press!)
    jumpTo(20)
    draw(2)
    assert.deepEqual(globalThis.ended.splice(0), ['smooth'], `${name}: the line is on screen, the rest is theirs`)
    act(lift!)
    act(() => room.resume(false))
    draw()
  }
})

test('older lines aim at the line of a jump again only while it is out of sight and has no hand', async () => {
  let first = 0
  for (const [name, short, frames, hand, jumps] of [
    ['out of sight', 15, 2, false, 2],
    ['on screen', 0, 2, false, 1],
    ['at rest', 0, 20, false, 1],
    ['a hand', 0, 2, true, 1]
  ] as const) {
    globalThis.short = short
    globalThis.ended.length = 0
    let land: (lines: unknown[]) => void = nothing
    older = new Promise((done) => (land = done))
    Object.assign(room, { noMoreOlder: false })
    const loading = room.loadOlder()
    jumpTo(20)
    draw(frames)
    assert.equal(globalThis.jumps, 1)
    if (hand) act(() => log().heard.wheel!.forEach((run) => run({ deltaY: 1 })))
    first -= 50
    land(Array.from({ length: 50 }, (_, n) => line(first + n)))
    await loading
    for (let turn = 0; turn < 5 || log().lines.length < COUNT + 50; turn += 1) await new Promise((done) => setImmediate(done))
    draw(1)
    assert.equal(globalThis.jumps, jumps, name)
    assert.deepEqual(globalThis.ended, short ? [] : ['smooth'], `${name}: what the list still does for the jump`)
    act(() => room.resume(false))
    draw()
  }
  globalThis.short = 0
  older = Promise.resolve([])
})

test('the line of a jump counts for the trim only while the chat holds it', () => {
  const list = (room as unknown as { list: { seen: (holds: (id: string) => boolean) => { first: string; last: string } | null } }).list
  jumpTo(20)
  const { id } = line(20)
  assert.deepEqual(list.seen(() => true), { first: id, last: id })
  log().scrollTop = middleOf(40)
  const onScreen = list.seen((held) => held !== id)
  assert.notEqual(firstShown(), id)
  assert.equal(onScreen?.first, firstShown(), 'what is on screen counts')
  act(() => room.resume(false))
  draw()
})

test('a jump given up for the newest line stays at the newest line', () => {
  globalThis.short = -15
  jumpTo(20)
  draw(3)
  act(() => room.resume(false))
  draw(30)
  assert.equal(gap(), 0)
  assert.ok(!store.get(room.pausedAtom))
})

test('a line that never comes on screen is not chased for ever', () => {
  globalThis.short = 15
  jumpTo(20)
  const el = log()
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => el.scrolled, set: nothing })
  draw(200)
  delete (el as Record<string, unknown>).scrollTop
  const top = el.scrollTop
  draw(60)
  assert.equal(el.scrollTop, top)
})

test('a jump ends when the channel or the group changes', () => {
  const dogs = serverChat('dogs')
  const lines = Array.from({ length: COUNT }, (_, n) => ({ ...line(500 + n), channel: 'walks' }))
  act(() => room.seedChannels({ walks: lines } as never))
  act(() => dogs.showChannel('talk'))
  act(() => dogs.seedChannels({ talk: lines } as never))
  const places = {
    channel: [() => act(() => room.showChannel('walks')), () => act(() => room.showChannel('talk'))],
    group: [() => show('dogs'), () => show('cats')]
  }
  show('dogs')
  show('cats')
  for (const [name, [go, back]] of Object.entries(places)) {
    globalThis.short = 15
    jumpTo(20)
    draw(3)
    go!()
    draw(4)
    globalThis.jumps = 0
    const top = log().scrollTop
    draw(200)
    assert.equal(log().scrollTop, top, name)
    assert.equal(globalThis.jumps, 0, name)
    assert.ok(!lines.some((one) => one.id === room.lineSpot()?.id), `${name}: the place kept is one of its own lines`)
    back!()
    act(() => room.resume(false))
    draw()
  }
})

const openBlank = (atEnd = true) => {
  act(() => root.render(null))
  if (atEnd) room.keepSpot(null)
  show('cats')
  const el = log()
  const list = el.children[0]!.style as Record<string, unknown>
  list.visibility = 'hidden'
  const turn = (deltaY: number, more = {}) => {
    let kept = false
    const e = { deltaY, deltaMode: 0, ...more, stopImmediatePropagation: () => (kept = true) }
    act(() => el.heard.wheel?.forEach((run) => kept || run(e)))
    return kept
  }
  return { el, turn, uncover: () => void (list.visibility = '') }
}

test('a wheel turned while a chat is still blank counts from the newest line once it is drawn', () => {
  const { turn, uncover } = openBlank()
  assert.equal(turn(30), true)
  assert.equal(turn(-100), true)
  draw(4)
  assert.equal(gap(), 0)
  assert.equal(turn(-140), true)
  assert.equal(turn(40), true)
  uncover()
  draw(1)
  assert.equal(gap(), 200)
  scrolled()
  draw(60)
  act(() => mock.timers.tick(1000))
  assert.equal(gap(), 200)
  act(() => room.resume(false))
  draw()
})

test('the rest of a turn begun while a chat was blank counts too, until the browser scrolls by itself', () => {
  const { el, turn, uncover } = openBlank()
  turn(-100)
  uncover()
  draw(1)
  scrolled()
  assert.equal(turn(-20), false)
  draw(1)
  assert.equal(gap(), 120)
  scrolled()
  turn(-20)
  el.scrollTop -= 20
  draw(1)
  assert.equal(gap(), 140)
  scrolled()
  turn(-20)
  draw(1)
  assert.equal(gap(), 140)
  act(() => room.resume(false))
  draw()
})

test('a wheel is not held once a chat is drawn, nor in a chat that opens at an older line', () => {
  readAt(410)
  const older = openBlank(false)
  assert.equal(older.turn(-100), false)
  older.uncover()
  draw()
  const drawn = openBlank()
  drawn.uncover()
  draw(1)
  assert.equal(drawn.turn(-100), false)
  assert.equal(gap(), 0)
  const zoomed = openBlank()
  assert.equal(zoomed.turn(-100, { ctrlKey: true }), false)
  zoomed.uncover()
  draw()
  assert.equal(gap(), 0)
  const partly = openBlank()
  partly.uncover()
  partly.el.scrollTop = 0
  act(() => partly.turn(-100))
  for (let i = 0; i < 6; i += 1) {
    partly.el.scrollTop = 0
    draw(1)
  }
  assert.equal(gap(), 100)
  act(() => room.resume(false))
  draw()
})

const glideShortBy = (px: number) => {
  readAt(410)
  const el = log()
  el.scrollTo = () => void (el.scrollTop = el.scrollHeight - VIEW - px)
  act(() => room.resume(true))
  draw(2)
  delete (el as Record<string, unknown>).scrollTo
  assert.equal(gap(), px)
  act(() => globalThis.nearEnd(true))
}

test('a glide back to the newest line that ends short goes on to the end', () => {
  for (const px of [2, 3, 34, 47]) {
    glideShortBy(px)
    draw()
    assert.equal(gap(), 0, `${px} px short`)
    assert.ok(!store.get(room.pausedAtom))
  }
})

test('typing while a glide ends does not leave it short', () => {
  glideShortBy(34)
  draw(3)
  act(() => tellWindow('keydown'))
  draw()
  assert.equal(gap(), 0)
})

test('a glide still on its way is not cut off', () => {
  glideShortBy(40)
  for (const left of [30, 20, 10]) {
    draw(5)
    log().scrollTop = log().scrollHeight - VIEW - left
    draw(1)
    assert.equal(gap(), left)
  }
  draw()
  assert.equal(gap(), 0)
})

test('a hand that comes as a glide ends short keeps the chat', () => {
  const row = new FakeElement('p')
  const hands = {
    wheel: () => log().heard.wheel!.forEach((run) => run({ deltaY: -1 })),
    'finger that pulls': () => {
      log().heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 0 }] }))
      row.heard.touchmove!.forEach((run) => run({ target: row, touches: [{ clientY: 40 }] }))
    },
    pointerdown: () => log().heard.pointerdown!.forEach((run) => run({ pointerType: 'mouse' })),
    keydown: () => {
      log().heard.keydown!.forEach((run) => run({ key: 'ArrowUp' }))
      log().scrollTop -= 10
    }
  }
  for (const [name, take] of Object.entries(hands)) {
    glideShortBy(30)
    draw(3)
    act(take)
    const left = gap()
    draw(60)
    row.heard.touchend?.forEach((run) => run({ touches: [] }))
    tellWindow('pointerup')
    clock += 1000
    draw(60)
    assert.equal(gap(), left, name)
    act(() => room.resume(false))
    draw()
  }
})

test('a finger that only rests as a glide ends short lets it go on to the end once it is up', () => {
  const row = new FakeElement('p')
  glideShortBy(30)
  draw(3)
  act(() => {
    log().heard.pointerdown!.forEach((run) => run({ pointerType: 'touch' }))
    log().heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 0 }] }))
  })
  draw(30)
  assert.equal(gap(), 30)
  row.heard.touchend!.forEach((run) => run({ touches: [] }))
  tellWindow('touchend')
  clock += 1000
  draw(30)
  assert.equal(gap(), 0)
  assert.ok(!store.get(room.pausedAtom))
})

const heldInGlide = (runsOn: boolean, scrolls = false) => {
  readAt(410)
  const el = log()
  el.scrollTo = () => void (el.scrollTop += 100)
  el.isConnected = true
  act(() => room.resume(true))
  draw(2)
  delete (el as Record<string, unknown>).scrollTo
  const row = new FakeElement('p')
  act(() => {
    el.heard.pointerdown!.forEach((run) => run({ pointerType: 'touch' }))
    el.heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 0 }] }))
  })
  if (scrolls) act(() => el.heard.pointercancel!.forEach((run) => run({ pointerType: 'touch' })))
  for (let left = 12; left > 0; left -= 1) {
    if (runsOn) el.scrollTop += (gap() + 1) / 2
    draw(1)
  }
  delete (el as Record<string, unknown>).isConnected
  row.heard.touchend!.forEach((run) => run({ touches: [] }))
  tellWindow('touchend')
  return el.scrollTop
}

test('a finger on a glide that runs on under it stays with the newest line', () => {
  heldInGlide(true)
  assert.ok(!store.get(room.pausedAtom))
  act(() => room.resume(false))
  draw()
})

test('a finger the browser takes for a scroll in the glide lets go of the newest line', () => {
  heldInGlide(true, true)
  assert.ok(store.get(room.pausedAtom))
  act(() => room.resume(false))
  draw()
})

test('a finger that ends the glide, as in safari on a phone, pauses the chat where it is', () => {
  const at = heldInGlide(false)
  assert.ok(gap() > 200)
  assert.ok(store.get(room.pausedAtom))
  draw(90)
  assert.equal(log().scrollTop, at)
  act(() => room.resume(false))
  draw()
})

const tapThenGlideEnds = (grows: number) => {
  const row = new FakeElement('p')
  readAt(410)
  const el = log()
  el.scrollTo = () => void (el.scrollTop += 100)
  el.isConnected = true
  act(() => room.resume(true))
  draw(2)
  delete (el as Record<string, unknown>).scrollTo
  act(() => {
    el.heard.pointerdown!.forEach((run) => run({ pointerType: 'touch' }))
    el.heard.touchstart!.forEach((run) => run({ target: row, touches: [{ clientY: 0 }] }))
  })
  for (let left = 30; left > 0; left -= 1) {
    el.scrollTop += 5
    draw(1)
  }
  row.heard.touchend!.forEach((run) => run({ touches: [] }))
  tellWindow('touchend')
  delete (el as Record<string, unknown>).isConnected
  draw(10)
  assert.ok(gap() > 48)
  act(() => mock.timers.tick(900))
  assert.equal(gap(), 0, 'the end of the glide takes the chat to its end')
  globalThis.opened = { from: COUNT, by: grows }
  act(() => sizes.forEach((one) => one.run([...one.on].map((target) => ({ target })))))
  act(() => globalThis.nearEnd(true))
  draw(6)
}

test('a line drawn taller than expected just after a glide with a tap does not stay short of the end', () => {
  for (const px of [2, 40]) {
    tapThenGlideEnds(px)
    draw(60)
    assert.equal(gap(), 0, `${px} px taller`)
    assert.ok(!store.get(room.pausedAtom))
    globalThis.opened = { from: 0, by: 0 }
    act(() => room.resume(false))
    draw()
  }
})

test('a hand that reads back just after a glide with a tap keeps its place', () => {
  tapThenGlideEnds(40)
  const left = gap() + 30
  act(() => log().heard.touchstart!.forEach((run) => run({ target: new FakeElement('p'), touches: [{ clientY: 0 }] })))
  log().scrollTop -= 30
  draw(120)
  assert.equal(gap(), left)
  tellWindow('touchend')
  clock += 1000
  globalThis.opened = { from: 0, by: 0 }
  act(() => room.resume(false))
  draw()
})

let far = -400
const OUTAGE = 10_000
const between = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => line(from + n))
const lastShown = () => log().querySelectorAll('[data-id]').at(-1)!.attributes['data-id']
const realNow = Date.now
let later = 0
let newerAsked = 0
let down = false
let newerGate: Promise<void> | null = null

const pass = async (ms: number) => {
  for (let at = 0; at < ms; at += 100) {
    later += 100
    clock += 84
    act(() => mock.timers.tick(100))
    draw(1)
    for (let i = 0; i < 3; i += 1) await new Promise((done) => setImmediate(done))
  }
}
const look = (visibilityState: 'visible' | 'hidden') => {
  Object.assign(document, { visibilityState })
  act(() => [...seen].forEach((run) => run()))
}
const link = (phase: 'open' | 'closed') => act(() => store.set(room.phaseAtom, phase))

async function readingBack(before: () => void, run: () => Promise<void>) {
  Date.now = () => realNow() + later
  newerAsked = 0
  down = true
  history = async (url) => {
    const id = Number(url.searchParams.get('id')?.split('-')[0] ?? NaN) - 1000
    if (url.pathname.includes('/around/')) return Response.json({ lines: between(far - 60, far + 59) })
    if (!url.pathname.endsWith('/after')) return Response.json({ lines: between(COUNT - 50, COUNT - 1).slice(url.searchParams.has('id') ? 50 : 0) })
    newerAsked += 1
    const fails = down
    await newerGate
    return fails ? Response.json({ error: 'no' }, { status: 503 }) : Response.json({ lines: between(id + 1, id + 50) })
  }
  link('open')
  try {
    before()
    await room.openLine(line(far).id)
    await pass(2500)
    assert.equal(newerAsked, 1, 'newer lines are asked for')
    await run()
  } finally {
    down = false
    newerGate = null
    look('visible')
    link('open')
    act(() => room.resume(false))
    await pass(4000)
    history = null
    Date.now = realNow
    act(() => store.set(room.phaseAtom, 'connecting'))
  }
}
const readsOn = async (what: string, ms = 1000) => {
  await pass(ms)
  assert.equal(lastShown(), line(far + 109).id, what)
}

test('newer lines that fail are asked for every few seconds while someone looks', () =>
  readingBack(nothing, async () => {
    await pass(OUTAGE)
    assert.ok(newerAsked >= 3, `asked ${newerAsked} times`)
    down = false
    await readsOn('once the server is back', 3300)
  }))

test('a hidden tab asks once for newer lines that fail, and reads on when it is shown', () =>
  readingBack(
    () => look('hidden'),
    async () => {
      await pass(OUTAGE)
      assert.equal(newerAsked, 1)
      down = false
      look('visible')
      await readsOn('once it is shown')
    }
  ))

test('a tab hidden after newer lines failed stops asking', () =>
  readingBack(nothing, async () => {
    look('hidden')
    await pass(OUTAGE)
    assert.equal(newerAsked, 1)
    look('visible')
    await pass(200)
    assert.equal(newerAsked, 2)
    down = false
    await readsOn('shown while the server was still down', 3300)
  }))

test('a tab without a connection asks once for newer lines that fail, and reads on when it is back', () =>
  readingBack(
    () => link('closed'),
    async () => {
      await pass(OUTAGE)
      assert.equal(newerAsked, 1)
      down = false
      look('hidden')
      link('open')
      await pass(OUTAGE)
      assert.equal(newerAsked, 1, 'connected but hidden')
      look('visible')
      await readsOn('connected and shown')
    }
  ))

test('newer lines still owed or on their way never reach the next account', async () => {
  for (const onItsWay of [false, true]) {
    let go = nothing as () => void
    await readingBack(
      () => {
        look('hidden')
        if (onItsWay) newerGate = new Promise((done) => (go = done))
        down = !onItsWay
      },
      async () => {
        act(() => store.set(meAtom, 'eve'))
        await pass(200)
        down = false
        look('visible')
        go()
        await pass(4000)
        assert.equal(newerAsked, 1)
        assert.notEqual(lastShown(), line(far + 109).id)
        act(() => store.set(meAtom, 'bob'))
        far -= 400
      }
    )
  }
})
