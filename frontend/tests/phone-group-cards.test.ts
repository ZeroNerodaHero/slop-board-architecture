import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const MAKE = "import { createElement } from 'react'; export const MakeGroupDialog = ({ onClose }) => createElement('dialog', { id: 'groups-make', onClick: onClose })"

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    if (url.endsWith('/MakeGroupDialog.tsx')) return { format: 'module', source: MAKE, shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
type Listener = (event: unknown) => void
interface FakeNode {
  [key: string]: unknown
  nodeName: string
  textContent: string
  parentNode: FakeNode | null
  kids: FakeNode[]
  marks: Record<string, string>
  heard: { type: string; run: Listener; capture: boolean }[]
}
const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }

function nodeOf(name: string, nodeType = 1): FakeNode {
  const node: FakeNode = {
    nodeType,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    dataset: {},
    textContent: '',
    parentNode: null,
    kids: [],
    marks: {},
    heard: [],
    focus: nothing,
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    setAttribute: (key: string, value: string) => void (node.marks[key] = String(value)),
    removeAttribute: (key: string) => void delete node.marks[key],
    addEventListener: (type: string, run: Listener, options?: boolean | { capture?: boolean }) =>
      void node.heard.push({ type, run, capture: typeof options === 'object' ? options.capture === true : options === true }),
    removeEventListener: nothing,
    removeChild: (kid: FakeNode) => {
      node.kids = node.kids.filter((one) => one !== kid)
      kid.parentNode = null
    },
    appendChild: (kid: FakeNode) => {
      kid.parentNode?.kids.splice(kid.parentNode.kids.indexOf(kid), 1)
      kid.parentNode = node
      node.kids.push(kid)
    },
    insertBefore: (kid: FakeNode, before: FakeNode) => {
      kid.parentNode?.kids.splice(kid.parentNode.kids.indexOf(kid), 1)
      kid.parentNode = node
      node.kids.splice(node.kids.indexOf(before), 0, kid)
    }
  }
  return node
}
page.createElement = (name: string) => nodeOf(name)
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = (text: string) => Object.assign(nodeOf('#text', 3), { textContent: text, nodeValue: text })

class Watcher {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  location: new URL('http://localhost/'),
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  matchMedia: () => ({ matches: true, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  document: Object.assign(page, { documentElement: { ...nodeOf('html'), classList: { toggle: nothing, add: nothing, remove: nothing } }, body: nodeOf('body'), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, visibilityState: 'visible' })
})

const port: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: () => void; start: () => void; close: () => void } = { onmessage: null, postMessage: nothing, start: nothing, close: nothing }
Object.assign(globalThis, {
  __BUILD__: 'test',
  SharedWorker: class {
    port = port
    addEventListener = nothing
  }
})
const hear = (name: string, what: string, data: object = {}) => port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group: name, what, ...data } } })

const calls: string[] = []
let pending = false
let joining: Promise<void> | null = null
let listDown = false
let own: unknown[] = []
let more: unknown[] = []
let cap = 2
let held: Promise<void> | null = null
let asked = 0
let visit = 0
let searchDown = false
let readsAtOnce = false
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  const method = init?.method ?? 'GET'
  const early = readsAtOnce ? { yours: own, discover: more, groups_per_owner: cap } : null
  if (method !== 'GET') calls.push(`${method} ${path}`)
  if (method === 'POST') await joining
  if (method === 'GET' && path === '/api/explore') {
    asked += 1
    await held
  }
  if (searchDown && path === '/api/explore') return new Response('{"error":"down"}', { status: 500 })
  if (listDown && path === '/api/groups/trending') return new Response('{"error":"down"}', { status: 500 })
  const body = path === '/api/explore' ? early ?? { yours: own, discover: more, groups_per_owner: cap } : path === '/api/groups' ? [] : path === '/api/groups/trending' ? { updated_at: 0, groups: [] } : { pending }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement, useLayoutEffect, useState } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { authDialogAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { exploreViewer, leftServer } = await import('../src/infra/atoms/groups-atoms.ts')
const { trendingQuery } = await import('../src/infra/atoms/home-atoms.ts')
const { WindowKeeper } = await import('../src/shared-components/WindowKeeper.tsx')
const { PhoneGroups, usePhoneGroups } = await import('../src/app/home/phone-groups.tsx')
const { useGroupLists } = await import('../src/app/home/group-lists.ts')

const group = (name: string, mine: boolean) => ({ name, slug: name, title: name, tag: 7, badge: 'tag', color: '#3fb950', text_color: null, about: 'words', members: 3, public: true, adult: false, mine, icon: null, banner: null, score: mine ? 0 : 4 })
const groups = [group('mine', true), group('open', false)]

let at = ''
function Where() {
  const { pathname } = useLocation()
  useLayoutEffect(() => {
    at = pathname
  })
  return null
}

const inside = (node: FakeNode): FakeNode[] => [node, ...node.kids.flatMap(inside)]
const words = (node: FakeNode): string => (node.nodeType === 3 ? String(node.nodeValue) : node.textContent) + node.kids.map(words).join('')

const cardsOf = (box: FakeNode) => inside(box).filter((node) => node.nodeName === 'LI' && part(node, 'A'))
const listed = (box: FakeNode, id: string) => {
  const list = inside(box).find((node) => node.marks.id === id)
  return list ? cardsOf(list).map((card) => part(card, 'A')!.marks['aria-label']!.split(' ')[0]!) : null
}
const yours = (box: FakeNode) => listed(box, 'home-groups-yours')
const discover = (box: FakeNode) => listed(box, 'home-groups-list')
const byId = (box: FakeNode, id: string) => inside(box).find((node) => node.marks.id === id)

type Loaded = ReturnType<typeof usePhoneGroups>
function Held(loaded: Loaded) {
  const [text, onText] = useState('')
  return createElement(PhoneGroups, { ...loaded, text, onText })
}
function Live() {
  return createElement(Held, usePhoneGroups())
}

const drawn: { me: string | null | undefined; names: string[] }[] = []
function Seen() {
  const { yours, discover } = useGroupLists({ trending: groups, trendingFailed: false, words: '', seen: true, held: null })
  drawn.push({ me: store.get(meAtom), names: [...yours, ...discover.map((row) => row.group)].map((one) => one.name) })
  return null
}

const EXPLORE = ['explore']
const seed = () => queryClient.setQueryData(EXPLORE, { yours: own, discover: more, groups_per_owner: cap, whose: exploreViewer() })

const open = new Set<() => void>()
afterEach(() => {
  for (const close of open) close()
  open.clear()
})

function mount(live = false, seeded = true) {
  if (seeded) seed()
  const box = nodeOf('div')
  const root = createRoot(box as unknown as Element)
  const parts = [createElement(Where, { key: 'where' }), createElement(Seen, { key: 'seen' }), live ? createElement(Live, { key: 'groups' }) : createElement(Held, { key: 'groups', groups, failed: false, retry: nothing })]
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(WindowKeeper, null, parts))))))
  const cards = cardsOf(box)
  const tap = (target: FakeNode) => {
    const event = { type: 'click', target, button: 0, detail: 1, timeStamp: Date.now(), bubbles: true, cancelable: true, defaultPrevented: false, preventDefault: nothing, stopPropagation: nothing }
    for (const capture of [true, false]) for (const one of box.heard) if (one.type === 'click' && one.capture === capture) flushSync(() => one.run(event))
  }
  const close = () => flushSync(() => root.unmount())
  open.add(close)
  return { box, cards, tap, close }
}
const part = (card: FakeNode, name: string) => card.kids.find((kid) => kid.nodeName === name)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const settle = () => pause(40)
async function until(ok: () => boolean) {
  for (let i = 0; i < 500 && !ok(); i++) await pause(10)
}

beforeEach(() => {
  calls.length = 0
  drawn.length = 0
  pending = false
  listDown = false
  searchDown = false
  readsAtOnce = false
  own = [group('mine', true)]
  more = [group('open', false)]
  cap = 2
  held = null
  asked = 0
  queryClient.clear()
  at = ''
  flushSync(() => {
    store.set(meAtom, `ann${++visit}`)
    store.set(authDialogAtom, null)
  })
})
after(() => {
  queryClient.clear()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

test('a tap anywhere on the card link opens the group and joins nothing', async () => {
  const count = inside(part(mount().cards[1]!, 'A')!).length
  assert.ok(count > 8)
  for (let i = 0; i < count; i++) {
    const { cards, tap, close } = mount()
    assert.equal(at, '/')
    tap(inside(part(cards[1]!, 'A')!)[i]!)
    await until(() => at !== '/')
    assert.equal(at, '/groups/open')
    assert.deepEqual(calls, [])
    close()
  }
})

test('a tap on join joins that group and opens nothing', async () => {
  const { cards, tap, close } = mount()
  tap(part(cards[1]!, 'BUTTON')!)
  await until(() => calls.length > 0)
  await settle()
  assert.deepEqual(calls, ['POST /api/groups/open/join'])
  assert.equal(at, '/')
  close()
})

test('a join that waits for a yes says asked', async () => {
  pending = true
  const { cards, tap, close } = mount()
  const join = part(cards[1]!, 'BUTTON')!
  assert.equal(words(join), 'join')
  tap(join)
  await until(() => words(join) === 'asked')
  assert.equal(words(join), 'asked')
  close()
})

for (const [who, stays] of [['ann', true], ['bob', false], [null, false]] as const)
  test(`what a join answered is not left for ${stays ? 'nobody else' : who ?? 'nobody'}`, async () => {
    for (const late of [false, true]) {
      flushSync(() => store.set(meAtom, 'ann'))
      pending = true
      let land = nothing as () => void
      joining = late ? new Promise((done) => (land = done)) : null
      const { box, cards, tap, close } = mount()
      const button = () => part(cardsOf(box).find((card) => part(card, 'A')!.marks['aria-label']!.startsWith('open ')) ?? nodeOf('li'), 'BUTTON')
      const join = part(cards[1]!, 'BUTTON')!
      tap(join)
      if (late) await settle()
      else await until(() => words(join) === 'asked')
      flushSync(() => store.set(meAtom, who))
      land()
      await until(() => !!button())
      await settle()
      assert.equal(words(button()!), stays ? 'asked' : 'join')
      assert.equal(button()!.marks['aria-disabled'], String(stays))
      joining = null
      close()
    }
  })

test('signed out, join asks for a log in and nothing else', async () => {
  flushSync(() => store.set(meAtom, null))
  own = []
  const { cards, tap, close } = mount()
  tap(part(cards[0]!, 'BUTTON')!)
  await until(() => store.get(authDialogAtom) !== null)
  await settle()
  assert.ok(store.get(authDialogAtom))
  assert.deepEqual(calls, [])
  assert.equal(at, '/')
  close()
})

test('your own card has no button at all', () => {
  const { cards, close } = mount()
  assert.equal(cards[0]!.kids.length, 1)
  assert.doesNotMatch(words(cards[0]!), /join/)
  close()
})

test('a tap on joined neither leaves nor opens', async () => {
  const { box, cards, tap, close } = mount()
  tap(part(cards[1]!, 'BUTTON')!)
  own = [...own, group('open', true)]
  more = []
  await until(() => !!part(cardsOf(box)[1]!, 'SPAN'))
  await settle()
  calls.length = 0
  const joined = part(cardsOf(box)[1]!, 'SPAN')!
  assert.equal(words(joined), 'joined')
  tap(joined)
  await settle()
  assert.deepEqual(calls, [])
  assert.equal(at, '/')
  close()
})

test('a tap on join while it is busy or asked opens nothing', async () => {
  pending = true
  const { cards, tap, close } = mount()
  const join = part(cards[1]!, 'BUTTON')!
  tap(join)
  tap(join)
  await until(() => words(join) === 'asked')
  tap(join)
  await settle()
  assert.deepEqual(calls, ['POST /api/groups/open/join'])
  assert.equal(at, '/')
  assert.equal(join.disabled, undefined)
  assert.equal(join.marks['aria-disabled'], 'true')
  close()
})

test('a join that worked stays joined when the list does not load again', async () => {
  queryClient.setQueryData(trendingQuery.queryKey, { updated_at: 1, groups })
  listDown = true
  searchDown = true
  const { box, cards, tap, close } = mount(true)
  tap(part(cards[1]!, 'BUTTON')!)
  await until(() => !!part(cardsOf(box)[1]!, 'SPAN'))
  await settle()
  const now = cardsOf(box)
  assert.equal(words(part(now[1]!, 'SPAN')!), 'joined')
  close()
})

test('an open group is a globe on the banner, with no words of its own', () => {
  const { cards, close } = mount()
  for (const card of cards) {
    const link = part(card, 'A')!
    const marks = inside(link).filter((node) => node.marks['data-kind'] === 'open')
    assert.equal(marks.length, 1)
    assert.ok(inside(marks[0]!).some((node) => node.nodeName === 'SVG'))
    assert.doesNotMatch(words(link), /open group/)
  }
  close()
})

test('the card says its rank and its own line', () => {
  const { cards, close } = mount()
  assert.equal(part(cards[0]!, 'A')!.marks['aria-label'], 'mine #0007, 3 members, joined, open group, words')
  assert.equal(part(cards[1]!, 'A')!.marks['aria-label'], 'open #0007, no.2, 3 members, open group, words')
  close()
})

const names = (box: FakeNode) => cardsOf(box).map((card) => part(card, 'A')!.marks['aria-label']!.split(',')[0]!)
const field = (box: FakeNode) => inside(box).find((node) => node.nodeName === 'INPUT')!
function type(box: FakeNode, text: string) {
  const key = Object.keys(field(box)).find((name) => name.startsWith('__reactProps'))!
  flushSync(() => (field(box)[key] as { onChange: (event: unknown) => void }).onChange({ target: { value: text } }))
}

test('a search box stands where the heading was', () => {
  const { box, close } = mount()
  assert.equal(field(box).marks.placeholder ?? field(box).placeholder, 'search groups')
  assert.doesNotMatch(words(box), /trending|this week|\d joined/)
  close()
})

test('typing keeps the groups that match by name, number or line, and clearing brings all back', async () => {
  const cats = { ...group('cats', false), tag: 42, about: 'whiskers' }
  more = [group('open', false), cats]
  queryClient.setQueryData(trendingQuery.queryKey, { updated_at: 1, groups: [...groups, cats] })
  const { box, close } = mount(true)
  for (const text of ['CAT', '0042', '#0042', ' whisk ']) {
    type(box, text)
    assert.deepEqual(names(box), ['cats #0042'], text)
    assert.match(words(box), /no\.3/)
  }
  type(box, '')
  assert.deepEqual(names(box), ['mine #0007', 'open #0007', 'cats #0042'])
  close()
})

test('a search finds a public group the list left out, once, and no private one', async () => {
  more = [group('open', false), group('opener', false), { ...group('open-secret', false), public: false }]
  const { box, close } = mount(false, false)
  type(box, 'open')
  await until(() => names(box).length === 2)
  assert.deepEqual(names(box), ['open #0007', 'opener #0007'])
  type(box, '')
  assert.deepEqual(names(box), ['mine #0007', 'open #0007', 'opener #0007'])
  close()
})

test('no match says so only once every group was looked at', async () => {
  const { box, close } = mount(false, false)
  type(box, 'zebra')
  assert.doesNotMatch(words(box), /no groups/)
  await until(() => /no groups found/.test(words(box)))
  assert.match(words(box), /no groups found/)
  assert.deepEqual(names(box), [])
  close()
})

test('a search that did not load offers another try', async () => {
  searchDown = true
  const { box, close } = mount(false, false)
  type(box, 'zebra')
  await until(() => /groups did not load/.test(words(box)))
  assert.match(words(box), /groups did not load/)
  assert.doesNotMatch(words(box), /no groups found/)
  close()
})

test('a search that did not load keeps the cards that match and offers another try under them', async () => {
  searchDown = true
  const { box, close } = mount(false, false)
  type(box, 'open')
  assert.deepEqual(names(box), ['open #0007'])
  assert.doesNotMatch(words(box), /groups did not load/)
  await until(() => /groups did not load/.test(words(box)))
  assert.deepEqual(names(box), ['open #0007'])
  assert.match(words(box), /open.*groups did not load/)
  assert.doesNotMatch(words(box), /no groups found/)
  type(box, '')
  assert.deepEqual(names(box), ['open #0007'])
  assert.ok(byId(box, 'home-groups-yours-failed'))
  assert.equal(byId(box, 'home-groups-search-failed'), undefined)
  close()
})

const COVERS = /^(?:absolute|fixed|sticky|relative|pointer-events-.*|z-.*|-?inset-.*|-?(?:top|bottom|left|right)-.*|-m.*|m[btlrxy]?-.*|-?translate-.*|before|after|float-.*|order-.*)$/
const SETTINGS_ONLY = /^slim:/
const parts = (list: string) =>
  list
    .split(/\s+/)
    .filter((one) => !SETTINGS_ONLY.test(one))
    .flatMap((one) => one.split(/:(?![^[]*\])/))

test('by class name, nothing can lay the link over join or switch join off (this test sees no layout)', () => {
  for (const bad of ['absolute inset-x-0 inset-y-0 z-[1]', '-mb-11 pb-11', 'pointer-events-none', 'after:-inset-2']) assert.ok(parts(bad).some((one) => COVERS.test(one)), bad)
  const { cards, close } = mount()
  for (const card of cards) {
    const link = part(card, 'A')!
    assert.deepEqual(
      inside(link).filter((node) => node.nodeName === 'BUTTON'),
      []
    )
    for (const node of card.kids) assert.deepEqual(parts(node.marks.class ?? '').filter((one) => COVERS.test(one)), [])
  }
  close()
})

const press = (box: FakeNode, tap: (target: FakeNode) => void, id: string) => tap(byId(box, id)!)

test('yours starts with create group, then favorites, then the order of the answer, private ones too', () => {
  own = [group('mine', true), { ...group('hidden', true), public: false }, { ...group('loved', true), favorite: true }]
  const { box, cards, close } = mount()
  const list = byId(box, 'home-groups-yours')!
  assert.equal(words(list.kids[0]!), 'create group')
  assert.deepEqual(yours(box), ['loved', 'mine', 'hidden'])
  assert.deepEqual(discover(box), ['open'])
  assert.match(part(cards[2]!, 'A')!.marks['aria-label']!, /private group/)
  assert.ok(inside(cards[2]!).some((node) => node.marks['data-kind'] === 'private'))
  close()
})

test('discover has the trending groups first with their numbers, then the others by members', () => {
  more = [{ ...group('small', false), members: 1 }, { ...group('big', false), members: 90 }, group('open', false), { ...group('secret', false), public: false }]
  const { box, close } = mount()
  assert.deepEqual(discover(box), ['open', 'big', 'small'])
  assert.match(words(byId(box, 'home-groups-list')!), /no\.2/)
  assert.doesNotMatch(words(box), /secret|no\.[13]/)
  close()
})

test('nothing left to discover says so in one line', () => {
  more = []
  const { box, close } = mount()
  assert.match(words(box), /discoverno more groups yet$/)
  close()
})

test('a joined group stays where it is, and is in yours the next time', async () => {
  own = [group('mine', true)]
  more = [group('open', false), { ...group('big', false), members: 90 }, { ...group('small', false), members: 1 }]
  const { box, tap, close } = mount()
  assert.deepEqual(discover(box), ['open', 'big', 'small'])
  tap(part(cardsOf(box)[2]!, 'BUTTON')!)
  own = [group('mine', true), { ...group('big', true), members: 91 }]
  more = [group('open', false), { ...group('small', false), members: 200 }]
  await until(() => asked > 0 && !!part(cardsOf(box)[2]!, 'SPAN'))
  await settle()
  assert.deepEqual(yours(box), ['mine'])
  assert.deepEqual(discover(box), ['open', 'big', 'small'])
  assert.equal(words(part(cardsOf(box)[2]!, 'SPAN')!), 'joined')
  close()
  const later = mount()
  assert.deepEqual(yours(later.box), ['mine', 'big'])
  assert.deepEqual(discover(later.box), ['open', 'small'])
  later.close()
})

test('the create tile opens the window', async () => {
  const { box, tap, close } = mount()
  press(box, tap, 'home-groups-create')
  await until(() => !!byId(box, 'groups-make'))
  assert.ok(byId(box, 'groups-make'))
  assert.equal(at, '/')
  press(box, tap, 'groups-make')
  assert.equal(byId(box, 'groups-make'), undefined)
  close()
})

test('at the limit the create tile says so and opens nothing', () => {
  own = [{ ...group('mine', true), owner: true }]
  cap = 1
  const { box, close } = mount()
  assert.match(words(byId(box, 'home-groups-create')!), /1 of 1 made/)
  assert.equal(byId(box, 'home-groups-create')!.marks.disabled, '')
  close()
})

for (const owned of [0, 1])
  test(`signed out, yours is the create tile alone, and after the log in the window ${owned ? 'stays shut at the limit' : 'opens'}`, async () => {
    flushSync(() => store.set(meAtom, null))
    own = []
    cap = 1
    const { box, tap, close } = mount()
    assert.deepEqual([yours(box), discover(box)], [[], ['open']])
    press(box, tap, 'home-groups-create')
    await settle()
    assert.equal(store.get(authDialogAtom), 'login')
    assert.equal(byId(box, 'groups-make'), undefined)
    own = owned ? [{ ...group('mine', true), owner: true }] : []
    flushSync(() => store.set(meAtom, 'zed'))
    flushSync(() => store.set(authDialogAtom, null))
    await until(() => asked > 0 && (owned ? yours(box)!.length === 1 : !!byId(box, 'groups-make')))
    await pause(100)
    assert.equal(!!byId(box, 'groups-make'), !owned)
    close()
  })

test('a log in that was closed leaves no window for later', async () => {
  flushSync(() => store.set(meAtom, null))
  own = []
  const { box, tap, close } = mount()
  press(box, tap, 'home-groups-create')
  await settle()
  flushSync(() => store.set(authDialogAtom, null))
  await settle()
  flushSync(() => store.set(meAtom, 'zoe'))
  await until(() => asked > 0)
  await pause(100)
  assert.equal(byId(box, 'groups-make'), undefined)
  close()
})

test('what a visitor saw is never taken for the groups of who logs in', async () => {
  flushSync(() => store.set(meAtom, null))
  own = []
  const { box, close } = mount()
  let land = nothing as () => void
  held = new Promise((done) => (land = done))
  flushSync(() => store.set(meAtom, 'yan'))
  await settle()
  assert.equal(byId(box, 'home-groups-yours')!.marks['aria-busy'], 'true')
  assert.ok(byId(box, 'home-groups-loading'))
  own = [group('mine', true)]
  land()
  await until(() => yours(box)!.length === 1)
  assert.deepEqual([yours(box), discover(box)], [['mine'], ['open']])
  close()
})

test('a search goes over both parts, and hides the create tile and a part with no match', () => {
  own = [group('mine', true), { ...group('opal', true), public: false }]
  const { box, close } = mount()
  type(box, 'op')
  assert.deepEqual([yours(box), discover(box)], [['opal'], ['open']])
  assert.equal(byId(box, 'home-groups-create'), undefined)
  type(box, 'opal')
  assert.deepEqual([yours(box), discover(box)], [['opal'], null])
  assert.doesNotMatch(words(box), /discover/)
  type(box, 'open')
  assert.deepEqual([yours(box), discover(box)], [null, ['open']])
  assert.doesNotMatch(words(box), /yours/)
  type(box, 'zebra')
  assert.equal(words(box), 'search groupsno groups found')
  type(box, '')
  assert.ok(byId(box, 'home-groups-create'))
  close()
})

test('while the groups are asked for both parts are bones, and a failure of yours leaves discover', async () => {
  let land = nothing as () => void
  held = new Promise((done) => (land = done))
  const { box, tap, close } = mount(false, false)
  await settle()
  assert.ok(byId(box, 'home-groups-create'))
  assert.equal(byId(box, 'home-groups-yours')!.marks['aria-busy'], 'true')
  assert.ok(byId(box, 'home-groups-loading'))
  assert.deepEqual([yours(box), discover(box)], [[], null])
  searchDown = true
  land()
  await until(() => !!byId(box, 'home-groups-yours-failed'))
  assert.deepEqual(discover(box), ['open'])
  searchDown = false
  tap(inside(byId(box, 'home-groups-yours-failed')!).find((node) => node.nodeName === 'BUTTON')!)
  await until(() => yours(box)!.length === 1)
  assert.deepEqual([yours(box), discover(box)], [['mine'], ['open']])
  close()
})

const secret = { ...group('ann-secret', true), public: false, about: 'only for ann' }
const seenBy = (who: string | null) => new Set(drawn.filter((one) => one.me === who).flatMap((one) => one.names))

for (const next of ['bob', null] as const)
  for (const late of [false, true])
    test(`no draw for ${next ?? 'a visitor'} holds a group of who was there before${late ? ', not even when their answer lands after the change' : ''}`, async () => {
      flushSync(() => store.set(meAtom, 'ann'))
      own = [secret, group('ann-open', true)]
      let first = nothing as () => void
      if (late) held = new Promise((done) => (first = done))
      const { box, close } = mount(true, !late)
      await settle()
      if (!late) assert.ok(seenBy('ann').has('ann-secret'))
      let second = nothing as () => void
      const before = held
      held = new Promise((done) => (second = done))
      own = next ? [group('bob-own', true)] : []
      store.set(meAtom, next)
      assert.equal(drawn.at(-1)!.me, 'ann')
      for (let i = 0; i < 500 && drawn.at(-1)!.me !== next; i++) await new Promise((done) => setImmediate(done))
      assert.equal(drawn.at(-1)!.me, next)
      assert.doesNotMatch(words(box), /ann-secret|only for ann/)
      if (before) {
        first()
        await settle()
      }
      assert.doesNotMatch(words(box), /ann-secret|only for ann/)
      second()
      await until(() => !!discover(box)?.length && (!next || yours(box)!.length === 1))
      await settle()
      assert.deepEqual(yours(box), next ? ['bob-own'] : [])
      assert.deepEqual([...seenBy(next)].filter((name) => name.startsWith('ann')), [])
      close()
    })

test('an answer that carries another person is never drawn, whoever put it there', () => {
  flushSync(() => store.set(meAtom, 'ann'))
  const anns = { yours: [secret], discover: more, groups_per_owner: cap, whose: exploreViewer() }
  flushSync(() => store.set(meAtom, 'bob'))
  drawn.length = 0
  for (const wrong of [anns, { ...anns, whose: undefined }]) {
    held = new Promise(nothing)
    queryClient.setQueryData(EXPLORE, wrong)
    const { box, close } = mount(true, false)
    assert.doesNotMatch(words(box), /ann-secret|only for ann/)
    assert.ok(byId(box, 'home-groups-loading'))
    close()
  }
  assert.deepEqual([...seenBy('bob')], ['open'])
})

startEvents()
port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
const cards = (box: FakeNode, id: string) => cardsOf(byId(box, id)!).map((card) => ({ says: part(card, 'A')!.marks['aria-label'], join: words(part(card, 'BUTTON') ?? nodeOf('i')) }))
const waits = () => {
  let land = nothing as () => void
  held = new Promise((done) => (land = done))
  return () => land()
}

for (const [how, tell] of [
  ['left', () => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 40 })],
  ['kicked from', () => hear('club', 'left', { who: store.get(meAtom), by: 'kick', members: 40 })],
  ['left without a live link', () => leftServer('club')]
] as const)
  test(`a public group you ${how === 'kicked from' ? 'are kicked from' : how} is in discover at once, and the answer moves nothing`, async () => {
    const club = { ...group('club', true), members: 41, owner: true, favorite: true, created_at: 2, joined_at: 5 }
    own = [group('mine', true), club]
    more = [group('open', false), { ...group('older', false), members: 40, created_at: 1 }, { ...group('newer', false), members: 40, created_at: 3 }, { ...group('big', false), members: 90, created_at: 4 }]
    const land = waits()
    const { box, close } = mount()
    await settle()
    const before = asked
    flushSync(tell)
    await until(() => yours(box)!.length === 1)
    assert.deepEqual([yours(box), discover(box)], [['mine'], ['open', 'big', 'older', 'club', 'newer']])
    const now = cards(box, 'home-groups-list')
    assert.deepEqual(now[3], { says: 'club #0007, 40 members, open group, words', join: 'join' })
    if (how === 'left without a live link') assert.equal(asked, before)
    own = [group('mine', true)]
    more = [more[0], more[1], { ...club, members: 40, mine: false, owner: false, favorite: false, joined_at: undefined }, more[2], more[3]]
    land()
    held = null
    void queryClient.invalidateQueries({ queryKey: EXPLORE })
    await settle()
    await settle()
    assert.deepEqual(cards(box, 'home-groups-list'), now)
    assert.deepEqual(yours(box), ['mine'])
    close()
  })

for (const [why, marks, tell] of [
  ['private', { public: false }, () => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 40 })],
  ['adult', { adult: true }, () => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 40 })],
  ['no adult field in the answer', { adult: undefined }, () => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 40 })],
  ['no adult field and no live link', { adult: undefined }, () => leftServer('club')],
  ['no public field in the answer', { public: undefined }, () => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 40 })],
  ['emptied', { members: 1 }, () => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 0 })],
  ['emptied without a live link', { members: 1 }, () => leftServer('club')],
  ['deleted', {}, () => hear('club', 'deleted')],
  ['banned', {}, () => hear('club', 'banned', { who: store.get(meAtom), reason: '', members: 40 })],
  ['left and then banned', {}, () => ['left', 'banned'].forEach((what) => hear('club', what, { who: store.get(meAtom), by: 'kick', reason: '', members: 40 }))],
  ['made private just before', {}, () => (hear('club', 'access', { public: false }), hear('club', 'left', { who: store.get(meAtom), by: 'kick', members: 40 }))],
  ['made adult just before', {}, () => (hear('club', 'adult', { adult: true }), hear('club', 'left', { who: store.get(meAtom), by: 'kick', members: 40 }))]
] as const)
  test(`a group you are out of is in neither list: ${why}`, async () => {
    own = [group('mine', true), { ...group('club', true), members: 41, ...marks }]
    const land = waits()
    const { box, close } = mount()
    assert.deepEqual(yours(box), ['mine', 'club'])
    flushSync(tell)
    await until(() => yours(box)!.length === 1)
    assert.deepEqual([yours(box), discover(box)], [['mine'], ['open']])
    own = [group('mine', true)]
    land()
    await settle()
    close()
  })

test('somebody else who leaves moves nothing, and hearing twice that you left keeps the card', async () => {
  own = [group('mine', true), { ...group('club', true), members: 41 }]
  const land = waits()
  const { box, close } = mount()
  flushSync(() => hear('club', 'left', { who: 'zed', by: 'leave', members: 40 }))
  await settle()
  assert.deepEqual([yours(box), discover(box)], [['mine', 'club'], ['open']])
  for (let i = 0; i < 2; i++) {
    flushSync(() => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 40 }))
    leftServer('club')
    await settle()
    assert.deepEqual([yours(box), discover(box)], [['mine'], ['open', 'club']])
  }
  assert.match(cards(box, 'home-groups-list')[1]!.says!, /40 members/)
  land()
  await settle()
  close()
})

for (const [what, marks] of [['adult', { adult: true }], ['access', { public: false }]] as const) {
  test(`a group you left that turns ${what === 'adult' ? 'adult' : 'private'} is out of discover at once, and an older answer does not bring it back`, async () => {
    own = [group('mine', true), { ...group('club', true), members: 41 }]
    const { box, close } = mount()
    await settle()
    readsAtOnce = true
    own = [group('mine', true)]
    more = [group('open', false), { ...group('club', false), members: 40 }]
    const land = waits()
    flushSync(() => hear('club', 'left', { who: store.get(meAtom), by: 'leave', members: 40 }))
    await until(() => yours(box)!.length === 1)
    assert.deepEqual(discover(box), ['open', 'club'])
    await until(() => asked > 0)
    await settle()
    const before = asked
    flushSync(() => hear('club', what, marks))
    await until(() => discover(box)!.length === 1)
    assert.deepEqual([yours(box), discover(box)], [['mine'], ['open']])
    assert.ok(!queryClient.getQueryData<{ discover: { name: string }[] }>(EXPLORE)!.discover.some(({ name }) => name === 'club'))
    held = null
    more = [group('open', false)]
    land()
    await until(() => asked > before)
    await settle()
    await settle()
    assert.deepEqual([yours(box), discover(box)], [['mine'], ['open']])
    close()
  })

  test(`your own group that turns ${what === 'adult' ? 'adult' : 'private'} stays in yours with its new mark`, async () => {
    own = [group('mine', true), group('club', true)]
    const { box, close } = mount()
    await settle()
    flushSync(() => hear('club', what, marks))
    await settle()
    assert.deepEqual([yours(box), discover(box)], [['mine', 'club'], ['open']])
    const row = queryClient.getQueryData<{ yours: Record<string, unknown>[] }>(EXPLORE)!.yours.find(({ name }) => name === 'club')!
    assert.deepEqual([row.public, row.adult], what === 'adult' ? [true, true] : [false, false])
    close()
  })

  test(`a group you just joined that turns ${what === 'adult' ? 'adult' : 'private'} goes from discover to yours`, async () => {
    more = [group('open', false), group('club', false)]
    const { box, tap, close } = mount()
    tap(part(cardsOf(box).find((card) => part(card, 'A')!.marks['aria-label']!.startsWith('club '))!, 'BUTTON')!)
    own = [group('mine', true), group('club', true)]
    more = [group('open', false)]
    await until(() => cards(box, 'home-groups-list').some(({ says, join }) => says!.startsWith('club ') && !join))
    await settle()
    assert.deepEqual([yours(box), discover(box)], [['mine'], ['open', 'club']])
    flushSync(() => hear('club', what, marks))
    await until(() => yours(box)!.length === 2)
    assert.deepEqual([yours(box), discover(box)], [['mine', 'club'], ['open']])
    close()
  })
}

test('discover skips an adult row of the answer, and yours keeps your own', () => {
  own = [group('mine', true), { ...group('club', true), adult: true }]
  more = [group('open', false), { ...group('late', false), adult: true }]
  const { box, close } = mount()
  assert.deepEqual([yours(box), discover(box)], [['mine', 'club'], ['open']])
  close()
})
