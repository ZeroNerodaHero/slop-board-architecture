import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const SHOWS = `import { useEffect } from 'react'; const shows = (what) => { useEffect(() => { globalThis.shown.push(what); return () => void globalThis.shown.splice(globalThis.shown.indexOf(what), 1) }, [what]); return null };`
const STUBS: [RegExp, string][] = [
  [/\/PhoneProfile\.tsx$/, `${SHOWS} export const PhoneProfileLoading = () => shows('loading'); export const ProfileEmpty = () => shows('empty'); export const PhoneProfile = ({ children }) => children`],
  [/\/About\.tsx$/, `${SHOWS} export const About = ({ name, edit, start }) => shows([name, edit ? 'mine' : 'theirs', start.followers].join(' '))`],
  [/\/PageView\.tsx$/, `${SHOWS} export const PageView = ({ name, meta }) => shows([name, 'theirs', meta.followers].join(' '))`],
  [/\/NoSuchUser\.tsx$/, `${SHOWS} export const NoSuchUser = () => shows('no such user')`],
  [/\/PageFrame\.tsx$/, 'export const HomeLink = () => null; export const PageFrame = ({ deskBar, phoneBar, children }) => [globalThis.phone ? phoneBar : deskBar, children]'],
  [/\/PhoneBio\.tsx$/, 'export const BioReader = () => null; export const useCut = () => false'],
  [/\/Button\.tsx$/, `${SHOWS} export const buttonClassName = () => ''; export const Button = ({ children, onClick }) => { if (children === 'try again') globalThis.press = onClick; return shows(typeof children === 'string' ? children : 'edit') }`],
  [/\/(Face|NotificationsBell|PresenceSquare|MenuButton|AvatarDialog|Tooltip)\.tsx$/, 'const none = () => null; export { none as Face, none as NotificationsBell, none as PresenceSquare, none as MenuButton, none as AvatarDialog }; export const Tooltip = ({ children }) => children ?? null; export const presenceStatus = none']
]
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('/shared-components/About')) return next(`${specifier}.tsx`, context)
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const stub = STUBS.find(([file]) => file.test(url))
    if (stub) return { format: 'module', source: stub[1], shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
type FakeNode = Record<string, unknown>
const heard = new EventTarget()
const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }) as EventTarget & FakeNode
const nodeOf = (name: string): FakeNode => ({
  nodeType: 1,
  nodeName: name.toUpperCase(),
  tagName: name.toUpperCase(),
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: page,
  style: { setProperty: nothing, removeProperty: nothing },
  dataset: {},
  textContent: '',
  classList: { toggle: nothing, add: nothing, remove: nothing },
  querySelector: () => null,
  querySelectorAll: () => [],
  contains: () => false,
  getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  ...Object.fromEntries(['focus', 'scrollTo', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'append', 'prepend', 'remove', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing]))
})
Object.assign(page, { createElement: nodeOf, createElementNS: (_: string, name: string) => nodeOf(name), createTextNode: () => ({ nodeType: 3, ownerDocument: page }), documentElement: nodeOf('html'), body: nodeOf('body'), head: nodeOf('head') })
class Watcher {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}
const kept = new Map<string, string>()
const reports: string[] = []
const shown: string[] = []
const screen = globalThis as unknown as { phone: boolean; press: () => void }
Object.assign(globalThis, {
  shown,
  phone: false,
  window: globalThis,
  document: page,
  __BUILD__: 'b1',
  location: new URL('http://local/profile/cat'),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  matchMedia: () => ({ get matches() { return screen.phone }, addEventListener: nothing, removeEventListener: nothing }),
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing,
  getComputedStyle: () => ({ overflowY: '' }),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard),
  dispatchEvent: heard.dispatchEvent.bind(heard)
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: (_: string, body: string) => reports.push(body) > 0 } })
const port = { onmessage: null as ((e: { data: object }) => void) | null, start: nothing, close: nothing, postMessage: nothing }
Object.assign(globalThis, { SharedWorker: class { port = port } })
const link = (on: boolean) => port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })

const says = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const down = () => says(503, { error: 'down' })
const cut = (): Response => {
  throw new TypeError('failed to fetch')
}
const FAILURES: [string, () => Response][] = [
  ['a cut connection', cut],
  ['a 500', () => says(500, { error: 'broke' })],
  ['a 502 page', () => new Response('<html></html>', { status: 502 })],
  ['a 429', () => says(429, { error: 'slow down', retry_after: 1 })]
]

let who: string | null = 'ann'
let failure: (() => Response) | null = null
let line: (() => void)[] | null = null
let hangs = false
let followers = 1
let asks: { name: string; at: number }[] = []
let cardAsks: string[] = []
AbortSignal.timeout = (ms) => {
  const cutOff = new AbortController()
  setTimeout(() => cutOff.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
  return cutOff.signal
}
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const path = new URL(String(input), 'http://local/').pathname
  const [, name, blocks] = path.match(/^\/api\/users\/(\w+)(\/about-blocks)?$/) ?? []
  if (!name) return path === '/api/me' ? (failure?.() ?? says(200, { name: who })) : says(200, path === '/api/dms' || path === '/api/following' ? [] : {})
  if (blocks) asks.push({ name, at: Date.now() })
  else cardAsks.push(name)
  const me = who
  const fans = followers
  const failed = failure
  if (blocks && hangs) await new Promise((_, stop) => init?.signal?.addEventListener('abort', () => stop(init.signal!.reason)))
  const waiting = line
  if (blocks && waiting) await new Promise<void>((go) => waiting.push(go))
  if (failed) return failed()
  if (name === 'none') return says(404, { error: 'no such user' })
  if (!blocks) return says(200, { name, bio: `seen by ${me}`, followers: fans, presence: 'offline', verified: true, avatar: null, following: false })
  return says(200, { blocks: [{ id: 'a', kind: 'text', md: 'hi', x: 0, y: 0, w: 4, h: 2 }], cols: 12, meta: {}, socials: { links: [] }, avatar: null, joined: '2026-01-01T00:00:00Z', followers: fans })
}) as typeof fetch

const { Provider, useAtomValue } = await import('jotai')
const { createElement, useEffect } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, Route, Routes, useNavigate } = await import('react-router-dom')
const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetHeld } = await import('../src/infra/about-held.ts')
const { forgetFollowing, peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { ProfilePage } = await import('../src/app/profile/ProfilePage.tsx')
const { AboutMePage } = await import('../src/app/about-me/AboutMePage.tsx')

const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}
const pass = async (ms: number) => {
  const step = ms > 60_000 ? 1_000 : ms > 3_000 ? 250 : 50
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left))
    await settle()
  }
}
const release = async (held: (() => void)[]) => {
  line = null
  for (const go of held) go()
  await settle()
}
const hold = () => (line = [] as (() => void)[])
const see = async (state: 'visible' | 'hidden') => {
  page.visibilityState = state
  page.dispatchEvent(new Event('visibilitychange'))
  await pass(50)
}
const onScreen = () => shown.filter((what) => what !== 'edit' && what !== 'log in')
const gaps = () => asks.slice(1).map((ask, i) => ask.at - asks[i]!.at)

let go: (to: string) => void = nothing
let leave: (() => void) | null = null
const Panel = () => {
  const me = useAtomValue(meAtom)
  const navigate = useNavigate()
  useEffect(() => void (go = navigate), [navigate])
  useEffect(() => forgetFollowing(), [me])
  return null
}
async function open(at: string) {
  const root = createRoot(nodeOf('div') as unknown as Element)
  const routes = createElement(
    Routes,
    null,
    createElement(Route, { path: '/profile/:name', element: createElement(ProfilePage) }),
    createElement(Route, { path: '/about-me/:name', element: createElement(AboutMePage) }),
    createElement(Route, { path: '*', element: null })
  )
  flushSync(() => root.render(createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: [at] }, routes, createElement(Panel)))))
  leave = () => flushSync(() => root.unmount())
  await settle()
}
const become = async (name: string | null) => {
  who = name
  flushSync(() => store.set(meAtom, name))
  await settle()
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  screen.phone = false
  who = 'ann'
  failure = null
  line = null
  hangs = false
  followers = 1
  page.visibilityState = 'visible'
  store.set(viewerUnsureAtom, false)
  store.set(meAtom, 'ann')
  forgetFollowing()
  forgetHeld()
  asks = []
  cardAsks = []
  reports.length = 0
})
afterEach(async () => {
  leave?.()
  leave = null
  failure = null
  await pass(1_000)
  assert.deepEqual(shown, [])
})

test('only the first failure of a series is reported', async () => {
  failure = () => says(500, { error: `broke ${asks.length}` })
  await open('/about-me/cat')
  await pass(60_000)
  assert.ok(asks.length > 5)
  assert.equal(reports.length, 1)
})

const PAGES = [
  ['a profile', '/profile/cat', 'cat theirs 1'],
  ['your own profile', '/profile/ann', 'ann mine 1'],
  ['an about page', '/about-me/cat', 'cat theirs 1']
] as const

for (const [what, at, wanted] of PAGES)
  for (const phone of [false, true])
    test(`${what} opened while the api is away shows by itself once it is back, ${phone ? 'phone' : 'desktop'}`, async () => {
      screen.phone = phone
      failure = down
      await open(at)
      assert.deepEqual(onScreen(), ['try again'])
      for (let i = 0; i < 40; i++) {
        await pass(250)
        assert.deepEqual(onScreen(), ['try again'], 'the words stay while it asks')
      }
      failure = null
      await pass(25_000)
      assert.deepEqual(onScreen(), [wanted])
      const asked = asks.length
      await pass(120_000)
      assert.equal(asks.length, asked, 'an answered page is left alone')
    })

for (const [what, fails] of FAILURES)
  test(`${what} is asked again`, async () => {
    failure = fails
    await open('/profile/cat')
    assert.deepEqual(onScreen(), ['try again'])
    failure = null
    await pass(3_000)
    assert.deepEqual(onScreen(), ['cat theirs 1'])
    assert.equal(asks.length, 2)
  })

for (const phone of [false, true])
  test(`the name's card comes back with the page, ${phone ? 'phone' : 'desktop'}`, async () => {
    screen.phone = phone
    failure = down
    await open('/profile/cat')
    await pass(5_000)
    const before = cardAsks.length
    failure = null
    await pass(25_000)
    assert.equal(store.get(peeksAtom).cat?.card.bio, 'seen by ann')
    assert.equal(cardAsks.length, before + 1)
  })

for (const at of ['/profile/none', '/about-me/none'])
  test(`a name nobody has is asked for once, ${at}`, async () => {
    await open(at)
    assert.deepEqual(onScreen(), ['no such user'])
    link(false)
    link(true)
    await pass(120_000)
    assert.equal(asks.length, 1)
  })

test('a name that turns out to be nobody after the api is back is an answer', async () => {
  failure = down
  await open('/profile/none')
  failure = null
  await pass(3_000)
  assert.deepEqual(onScreen(), ['no such user'])
  await pass(120_000)
  assert.equal(asks.length, 2)
})

test('a refusal is not asked again, and the button still asks', async () => {
  failure = () => says(403, { error: 'no' })
  await open('/profile/cat')
  link(false)
  link(true)
  await pass(120_000)
  assert.equal(asks.length, 1)
  assert.deepEqual(onScreen(), ['try again'])
  failure = null
  flushSync(() => screen.press())
  await settle()
  assert.deepEqual(onScreen(), ['cat theirs 1'])
})

test('the waits grow to 30 seconds and differ from tab to tab', async () => {
  failure = down
  const chance = mock.method(Math, 'random', () => 0)
  const runs: number[][] = []
  for (const random of [0, 0.9]) {
    chance.mock.mockImplementation(() => random)
    asks = []
    await open('/profile/cat')
    await pass(600_000)
    runs.push(gaps())
    leave?.()
    leave = null
  }
  chance.mock.restore()
  for (const waits of runs) {
    for (let i = 1; i < waits.length; i++) assert.ok(waits[i]! >= waits[i - 1]!, waits.join(' '))
    assert.ok(waits.at(-1)! >= 30_000 && waits.at(-1)! <= 31_000, waits.join(' '))
    assert.ok(waits.length < 28, String(waits.length))
  }
  assert.ok(runs[1]![4]! > runs[0]![4]! * 1.3)
})

test('a page refused for a minute is not asked for before that', async () => {
  failure = () => says(429, { error: 'slow down', retry_after: 60 })
  await open('/profile/cat')
  link(false)
  link(true)
  await pass(59_000)
  assert.equal(asks.length, 1)
  failure = null
  await pass(3_000)
  assert.deepEqual(onScreen(), ['cat theirs 1'])
})

test('the link coming back asks at once, also when it came during an ask that fails', async () => {
  failure = down
  await open('/profile/cat')
  await pass(120_000)
  const before = asks.length
  link(false)
  const held = hold()
  await pass(31_000)
  assert.equal(asks.length, before + 1)
  link(true)
  failure = null
  await release(held)
  await pass(2_100)
  assert.deepEqual(onScreen(), ['cat theirs 1'])
  assert.equal(asks.length, before + 2)
})

test('a hidden page does not ask, and does when it is seen again', async () => {
  failure = down
  await open('/profile/cat')
  await pass(3_000)
  await see('hidden')
  await pass(60_000)
  const hidden = asks.length
  await pass(120_000)
  assert.equal(asks.length, hidden)
  failure = null
  await see('visible')
  await pass(2_100)
  assert.deepEqual(onScreen(), ['cat theirs 1'])
  assert.equal(asks.length, hidden + 1)
})

test('an ask nobody answers is given up and asked again', async () => {
  failure = down
  await open('/profile/cat')
  hangs = true
  failure = null
  await pass(2_000)
  assert.equal(asks.length, 2)
  hangs = false
  await pass(27_000)
  assert.equal(asks.length, 2)
  await pass(5_000)
  assert.deepEqual(onScreen(), ['cat theirs 1'])
})

test('the button asks at once, shows the loading look and leaves one row of asks', async () => {
  failure = down
  await open('/about-me/cat')
  await pass(60_000)
  const held = hold()
  await pass(31_000)
  assert.equal(held.length, 1)
  const before = asks.length
  flushSync(() => screen.press())
  await settle()
  assert.equal(asks.length, before + 1)
  assert.deepEqual(onScreen(), [])
  await release(held)
  assert.deepEqual(onScreen(), ['try again'])
  asks = []
  await pass(20_000)
  assert.ok(asks.length <= 7, String(asks.length))
  failure = null
  flushSync(() => screen.press())
  await settle()
  assert.deepEqual(onScreen(), ['cat theirs 1'])
})

test('leaving the page ends the asks, also with one running', async () => {
  failure = down
  await open('/profile/cat')
  await pass(3_000)
  const held = hold()
  await pass(6_000)
  assert.equal(held.length, 1)
  const before = asks.length
  flushSync(() => go('/'))
  await release(held)
  link(false)
  link(true)
  heard.dispatchEvent(new Event('focus'))
  await pass(120_000)
  assert.equal(asks.length, before)
})

for (const at of ['/profile/', '/about-me/'])
  test(`another name ends the asks for the first, whose late answer never shows, ${at}`, async () => {
    failure = down
    await open(`${at}cat`)
    failure = null
    const held = hold()
    await pass(1_000)
    assert.equal(held.length, 1)
    line = null
    failure = down
    flushSync(() => go(`${at}dan`))
    await settle()
    await release(held)
    assert.deepEqual(onScreen(), ['try again'])
    await pass(10_000)
    failure = null
    await pass(25_000)
    assert.deepEqual(onScreen(), ['dan theirs 1'])
    assert.equal(asks.filter((ask) => ask.name === 'cat').length, 2)
  })

for (const phone of [false, true])
  for (const running of [false, true])
    for (const [what, at, next, wanted] of [
      ['signing out', '/profile/cat', null, 'cat theirs 2'],
      ['signing out on your own profile', '/profile/ann', null, 'ann theirs 2'],
      ['switching accounts', '/profile/cat', 'bob', 'cat theirs 2'],
      ['switching to the account of the profile', '/profile/bob', 'bob', 'bob mine 2']
    ] as const)
      test(`${what} while it waits shows only the new account, ${running ? 'an ask running' : 'between asks'}, ${phone ? 'phone' : 'desktop'}`, async () => {
        screen.phone = phone
        failure = down
        await open(at)
        await pass(3_000)
        const held = running ? hold() : []
        if (running) await pass(6_000)
        assert.equal(held.length, running ? 1 : 0)
        line = null
        await become(next)
        await release(held)
        await pass(5_000)
        assert.deepEqual(onScreen(), ['try again'])
        followers = 2
        failure = null
        await pass(25_000)
        assert.deepEqual(onScreen(), [wanted])
        assert.equal(store.get(peeksAtom)[at.split('/').at(-1)!]?.card.bio, `seen by ${next}`)
      })

test('signing in while it waits shows the profile as yours', async () => {
  await become(null)
  failure = down
  await open('/profile/ann')
  await pass(3_000)
  await become('ann')
  failure = null
  await pass(25_000)
  assert.deepEqual(onScreen(), ['ann mine 1'])
})

test('your own rename while it waits leaves the old name with nobody', async () => {
  failure = down
  await open('/profile/none')
  await become('none')
  await pass(3_000)
  await become('ann')
  failure = null
  await pass(25_000)
  assert.deepEqual(onScreen(), ['no such user'])
  const asked = asks.length
  await pass(120_000)
  assert.equal(asks.length, asked)
})
