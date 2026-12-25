import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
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

const calls: string[] = []
let pending = false
let joining: Promise<void> | null = null
let listDown = false
let more: unknown[] = []
let asked = 0
let visit = 0
let searchDown = false
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  const method = init?.method ?? 'GET'
  if (method !== 'GET') calls.push(`${method} ${path}`)
  if (method === 'POST') await joining
  if (method === 'GET' && path === '/api/explore') asked += 1
  if (searchDown && path === '/api/explore') return new Response('{"error":"down"}', { status: 500 })
  if (listDown && path === '/api/groups/trending') return new Response('{"error":"down"}', { status: 500 })
  const body = path === '/api/explore' ? { yours: [], discover: more } : path === '/api/groups' ? [] : path === '/api/groups/trending' ? { updated_at: 0, groups: [] } : { pending }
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
const { trendingQuery } = await import('../src/infra/atoms/home-atoms.ts')
const { PhoneGroups, usePhoneGroups } = await import('../src/app/home/phone-groups.tsx')

const group = (name: string, mine: boolean) => ({ name, slug: name, title: name, tag: 7, badge: 'tag', color: '#3fb950', text_color: null, about: 'words', members: 3, public: true, mine, icon: null, banner: null, score: mine ? 0 : 4 })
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

type Loaded = ReturnType<typeof usePhoneGroups>
function Held(loaded: Loaded) {
  const [text, onText] = useState('')
  return createElement(PhoneGroups, { ...loaded, text, onText })
}
function Live() {
  return createElement(Held, usePhoneGroups())
}

function mount(live = false) {
  const box = nodeOf('div')
  const root = createRoot(box as unknown as Element)
  const parts = [createElement(Where, { key: 'where' }), live ? createElement(Live, { key: 'groups' }) : createElement(Held, { key: 'groups', groups, failed: false, retry: nothing })]
  flushSync(() => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, parts)))))
  const cards = inside(box).filter((node) => node.nodeName === 'LI')
  const tap = (target: FakeNode) => {
    const event = { type: 'click', target, button: 0, detail: 1, timeStamp: Date.now(), bubbles: true, cancelable: true, defaultPrevented: false, preventDefault: nothing, stopPropagation: nothing }
    for (const capture of [true, false]) for (const one of box.heard) if (one.type === 'click' && one.capture === capture) flushSync(() => one.run(event))
  }
  return { box, cards, tap, close: () => flushSync(() => root.unmount()) }
}
const part = (card: FakeNode, name: string) => card.kids.find((kid) => kid.nodeName === name)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const settle = () => pause(40)
async function until(ok: () => boolean) {
  for (let i = 0; i < 500 && !ok(); i++) await pause(10)
}

beforeEach(() => {
  calls.length = 0
  pending = false
  listDown = false
  searchDown = false
  more = []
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

for (const [who, own] of [['ann', true], ['bob', false], [null, false]] as const)
  test(`what a join answered is not left for ${own ? 'nobody else' : who ?? 'nobody'}`, async () => {
    for (const late of [false, true]) {
      flushSync(() => store.set(meAtom, 'ann'))
      pending = true
      let land = nothing as () => void
      joining = late ? new Promise((done) => (land = done)) : null
      const { cards, tap, close } = mount()
      const join = part(cards[1]!, 'BUTTON')!
      tap(join)
      if (late) await settle()
      else await until(() => words(join) === 'asked')
      flushSync(() => store.set(meAtom, who))
      land()
      await settle()
      assert.equal(words(join), own ? 'asked' : 'join')
      assert.equal(join.marks['aria-disabled'], String(own))
      joining = null
      close()
    }
  })

test('signed out, join asks for a log in and nothing else', async () => {
  flushSync(() => store.set(meAtom, null))
  const { cards, tap, close } = mount()
  tap(part(cards[1]!, 'BUTTON')!)
  await until(() => store.get(authDialogAtom) !== null)
  await settle()
  assert.ok(store.get(authDialogAtom))
  assert.deepEqual(calls, [])
  assert.equal(at, '/')
  close()
})

test('a tap on joined neither leaves nor opens', async () => {
  const { cards, tap, close } = mount()
  assert.equal(part(cards[0]!, 'BUTTON'), undefined)
  const joined = part(cards[0]!, 'SPAN')!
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
  const { box, cards, tap, close } = mount(true)
  tap(part(cards[1]!, 'BUTTON')!)
  await until(() => !inside(box).some((node) => node.nodeName === 'BUTTON'))
  await settle()
  const now = inside(box).filter((node) => node.nodeName === 'LI')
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
  assert.equal(part(cards[0]!, 'A')!.marks['aria-label'], 'mine #0007, no.1, 3 members, joined, open group, words')
  assert.equal(part(cards[1]!, 'A')!.marks['aria-label'], 'open #0007, no.2, 3 members, open group, words')
  close()
})

const names = (box: FakeNode) => inside(box).filter((node) => node.nodeName === 'LI').map((card) => part(card, 'A')!.marks['aria-label']!.split(',')[0]!)
const field = (box: FakeNode) => inside(box).find((node) => node.nodeName === 'INPUT')!
function type(box: FakeNode, text: string) {
  const key = Object.keys(field(box)).find((name) => name.startsWith('__reactProps'))!
  flushSync(() => (field(box)[key] as { onChange: (event: unknown) => void }).onChange({ target: { value: text } }))
}

test('a search box stands where the heading was', () => {
  const { box, close } = mount()
  assert.equal(field(box).marks.placeholder ?? field(box).placeholder, 'search groups')
  assert.doesNotMatch(words(box), /trending|this week|\d joined/)
  assert.equal(asked, 0)
  close()
})

test('typing keeps the groups that match by name, number or line, and clearing brings all back', async () => {
  const cats = { ...group('cats', false), tag: 42, about: 'whiskers' }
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
  const { box, close } = mount()
  type(box, 'open')
  await until(() => names(box).length === 2)
  assert.deepEqual(names(box), ['open #0007', 'opener #0007'])
  type(box, '')
  assert.deepEqual(names(box), ['mine #0007', 'open #0007'])
  close()
})

test('no match says so only once every group was looked at', async () => {
  const { box, close } = mount()
  type(box, 'zebra')
  assert.doesNotMatch(words(box), /no groups/)
  await until(() => /no groups found/.test(words(box)))
  assert.match(words(box), /no groups found/)
  assert.deepEqual(names(box), [])
  close()
})

test('a search that did not load offers another try', async () => {
  searchDown = true
  const { box, close } = mount()
  type(box, 'zebra')
  await until(() => /groups did not load/.test(words(box)))
  assert.match(words(box), /groups did not load/)
  assert.doesNotMatch(words(box), /no groups found/)
  close()
})

test('a search that did not load keeps the cards that match and offers another try under them', async () => {
  searchDown = true
  const { box, close } = mount()
  type(box, 'open')
  assert.deepEqual(names(box), ['open #0007'])
  assert.doesNotMatch(words(box), /groups did not load/)
  await until(() => /groups did not load/.test(words(box)))
  assert.deepEqual(names(box), ['open #0007'])
  assert.match(words(box), /open.*groups did not load/)
  assert.doesNotMatch(words(box), /no groups found/)
  type(box, '')
  assert.deepEqual(names(box), ['mine #0007', 'open #0007'])
  assert.doesNotMatch(words(box), /groups did not load/)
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
    assert.equal(card.kids.length, 2)
    for (const node of card.kids) assert.deepEqual(parts(node.marks.class ?? '').filter((one) => COVERS.test(one)), [])
  }
  assert.equal(typeof part(cards[0]!, 'SPAN')!.onclick, 'function')
  close()
})
