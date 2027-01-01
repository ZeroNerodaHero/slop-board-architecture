import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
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
  ...Object.fromEntries(['focus', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing]))
})
Object.assign(page, { createElement: nodeOf, createElementNS: (_: string, name: string) => nodeOf(name), createTextNode: () => ({ nodeType: 3, ownerDocument: page }), documentElement: nodeOf('html'), body: nodeOf('body') })
const kept = new Map<string, string>()
const reports: string[] = []
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  location: new URL('http://local/profile/cat'),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  matchMedia: () => ({ matches: true, addEventListener: nothing, removeEventListener: nothing }),
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  Element: class {},
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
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
  ['a web page', () => new Response('<html></html>')],
  ['a 429', () => says(429, { error: 'slow down', retry_after: 1 })]
]
const friendOf = (name: string) => ({ name, verified: true, avatar: null, bio: '', presence: 'online', followed_at: '2026-11-02T00:00:00Z', mutual: true })
let friendsOf: Record<string, string[]> = {}

let who: string | null = 'ann'
let failure: (() => Response) | null = null
let line: (() => void)[] | null = null
let asks: { path: string; at: number }[] = []
let postLine: (() => void)[] | null = null
AbortSignal.timeout = (ms) => {
  const cutOff = new AbortController()
  setTimeout(() => cutOff.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
  return cutOff.signal
}
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const path = String(input)
  const [, name, act] = path.match(/^\/api\/users\/(\w+)\/(follow|unfollow)$/) ?? []
  if (name && who) {
    const rest = friendsOf[who]!.filter((friend) => friend !== name)
    friendsOf[who] = act === 'follow' ? [...rest, name] : rest
    const waiting = postLine
    if (waiting) await new Promise<void>((go) => waiting.push(go))
    return says(200, null)
  }
  if (path === '/api/anon-requests/7/accept' && who) {
    friendsOf[who] = [...friendsOf[who]!, 'eve']
    const waiting = postLine
    if (waiting) await new Promise<void>((go) => waiting.push(go))
    return says(200, { name: 'eve' })
  }
  if (!/^\/api\/(following|search)/.test(path)) return says(200, path === '/api/dms' ? [] : path === '/api/me' ? { name: who } : {})
  asks.push({ path, at: Date.now() })
  const me = who
  const list = me && friendsOf[me]!.map(friendOf)
  const failed = failure
  const waiting = line
  if (waiting) {
    await new Promise<void>((go, stop) => {
      waiting.push(go)
      init?.signal?.addEventListener('abort', () => stop(init.signal!.reason))
    })
  }
  if (failed) return failed()
  if (path === '/api/following') return list ? says(200, list) : says(401, { error: 'log in' })
  return says(200, path.endsWith('q=cat') ? [{ ...friendOf('cat'), following: true }] : [])
}) as typeof fetch

const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { follow, followingAtom, followingFailedAtom, forgetFollowing, loadFollowing, searchResultsAtom, setSearchQuery, unfollow } = await import('../src/infra/atoms/follow-atoms.ts')
const { acceptRequest } = await import('../src/infra/friend-asks.ts')
const { closeAllDms, dmActiveAtom, dmOpenAtom } = await import('../src/infra/atoms/dm-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { PhoneProfileActions } = await import('../src/app/profile/PhoneProfileActions.tsx')
const { FollowButton } = await import('../src/shared-components/FollowButton.tsx')
const { Results } = await import('../src/shared-components/Friends.tsx')

const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}
const pass = async (ms: number) => {
  const step = ms > 30_000 ? 1_000 : 50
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
const become = (name: string | null) => {
  who = name
  store.set(meAtom, name)
  closeAllDms()
  forgetFollowing()
  if (name) void loadFollowing()
}
const chat = () => (store.get(dmOpenAtom) ? store.get(dmActiveAtom) : null)
const friends = () => store.get(followingAtom)?.map((f) => f.name)
const gaps = () => asks.slice(1).map((ask, i) => ask.at - asks[i]!.at)

const drawn = (part: Parameters<typeof createElement>[0], props: object) =>
  createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(part, props))))
const PROFILE = { name: 'cat', ready: true, peek: { card: undefined, presence: undefined, failed: false, gone: false, retry: nothing } }
const profile = () => renderToStaticMarkup(drawn(PhoneProfileActions as never, PROFILE))
const results = () => renderToStaticMarkup(drawn(Results as never, { side: 'left', open: true, onPick: nothing, gap: 4 }))
const pressed = (name: string) => /data-following="true"/.test(renderToStaticMarkup(drawn(FollowButton as never, { id: 'press', name })))
const buttonOf = (html: string, id: string) => html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0]

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  who = 'ann'
  friendsOf = { ann: ['cat'], bob: ['dan'] }
  failure = null
  line = null
  postLine = null
  page.visibilityState = 'visible'
  store.set(viewerUnsureAtom, false)
  store.set(meAtom, 'ann')
  forgetFollowing()
  asks = []
  reports.length = 0
})
afterEach(async () => {
  store.set(meAtom, null)
  forgetFollowing()
  await pass(1_000)
})

test('only the first failure of a series is reported', async () => {
  failure = () => says(500, { error: `broke ${asks.length}` })
  setSearchQuery('cat')
  void loadFollowing()
  await pass(20_000)
  assert.equal(asks.length, 10)
  assert.equal(reports.length, 2)
})

for (const [what, fails] of FAILURES) {
  test(`${what} to the list of friends is asked again and never says "add friend"`, async () => {
    failure = fails
    await loadFollowing()
    assert.equal(store.get(followingFailedAtom), true)
    assert.doesNotMatch(profile(), /<button/)
    failure = null
    await pass(3_000)
    assert.deepEqual(friends(), ['cat'])
    assert.equal(store.get(followingFailedAtom), false)
    assert.match(profile(), /unfriend cat/)
    assert.match(buttonOf(profile(), 'profile-message')!, /aria-label="message cat"/)
    assert.equal(asks.length, 2)
  })

  test(`${what} to a search is asked again and never says "nothing called that"`, async () => {
    failure = fails
    setSearchQuery('cat')
    await pass(200)
    assert.equal(asks.length, 1)
    assert.doesNotMatch(results(), /nothing called that/)
    failure = null
    await pass(3_000)
    assert.deepEqual(store.get(searchResultsAtom).hits.map((hit) => hit.name), ['cat'])
    assert.match(results(), /id="result-cat"/)
    assert.equal(asks.length, 2)
  })
}

test('a slow list of friends does not say "add friend" either', async () => {
  const held = hold()
  void loadFollowing()
  await settle()
  assert.doesNotMatch(profile(), /add cat/)
  await release(held)
  assert.match(profile(), /unfriend cat/)
})

test('a real answer still says "add friend" and "nothing called that"', async () => {
  who = 'bob'
  await loadFollowing()
  assert.match(profile(), /add cat as a friend/)
  assert.equal(buttonOf(profile(), 'profile-message'), undefined)
  setSearchQuery('zed')
  await pass(300)
  assert.match(results(), /nothing called that/)
})

test('nobody logged in gets "follow" at once', () => {
  store.set(meAtom, null)
  forgetFollowing()
  assert.match(profile(), /follow cat/)
})

for (const [what, start] of [
  ['the list of friends', () => void loadFollowing()],
  ['a search', () => setSearchQuery('cat')]
] as const) {
  test(`${what} is asked for five times with growing waits, then left alone`, async () => {
    failure = down
    start()
    await pass(20_000)
    assert.equal(asks.length, 5)
    const waits = gaps()
    for (let i = 1; i < waits.length; i++) assert.ok(waits[i]! > waits[i - 1]!, waits.join(' '))
    await pass(600_000)
    assert.equal(asks.length, 5)
  })

  test(`${what} is not asked for by a hidden page, and is when it is back`, async () => {
    failure = down
    start()
    await pass(250)
    const before = asks.length
    await see('hidden')
    await pass(60_000)
    assert.ok(asks.length <= before + 1)
    const hidden = asks.length
    await pass(60_000)
    assert.equal(asks.length, hidden)
    failure = null
    await see('visible')
    await pass(2_000)
    assert.equal(asks.length, hidden + 1)
  })

  test(`${what} is asked for again when the connection is back after the tries ran out`, async () => {
    failure = down
    start()
    await pass(20_000)
    failure = null
    link(false)
    link(true)
    await pass(100)
    assert.equal(asks.length, 6)
    await pass(60_000)
    assert.equal(asks.length, 6)
  })

  test(`${what} refused for a minute is not asked for before that`, async () => {
    failure = () => says(429, { error: 'slow down', retry_after: 60 })
    start()
    await pass(59_000)
    assert.equal(asks.length, 1)
    failure = null
    await pass(3_000)
    assert.equal(asks.length, 2)
  })
}

test('a search that keeps failing says "could not load", and "try again" asks again', async () => {
  failure = down
  setSearchQuery('cat')
  await pass(400)
  assert.match(results(), /searching/)
  await pass(20_000)
  assert.match(results(), /could not load/)
  assert.match(results(), /try again/)
  failure = null
  setSearchQuery('cat')
  assert.match(results(), /searching/)
  await pass(200)
  assert.match(results(), /id="result-cat"/)
})

test('a refused search says so at once', async () => {
  failure = () => says(429, { error: 'too many searches. wait a minute', retry_after: 60 })
  setSearchQuery('cat')
  await pass(250)
  assert.match(results(), /could not load/)
})

test('a failed search is not asked again once the letters changed or are gone', async () => {
  failure = down
  setSearchQuery('cat')
  await pass(200)
  setSearchQuery('')
  await pass(20_000)
  assert.equal(asks.length, 1)
  setSearchQuery('cat')
  await pass(200)
  failure = null
  setSearchQuery('zed')
  await pass(20_000)
  assert.deepEqual(asks.map((ask) => ask.path.split('=')[1]), ['cat', 'cat', 'zed'])
})

test('a late failure does not take away an answer that is on screen', async () => {
  const first = hold()
  failure = down
  setSearchQuery('cat')
  await pass(200)
  line = null
  failure = null
  setSearchQuery('ca')
  setSearchQuery('cat')
  await pass(200)
  await release(first)
  await pass(5_000)
  assert.match(results(), /id="result-cat"/)
  assert.equal(asks.length, 2)
})

test('a phone profile opened after the tries ran out asks again', async () => {
  failure = down
  void loadFollowing()
  await pass(20_000)
  failure = null
  const root = createRoot(nodeOf('div') as unknown as Element)
  flushSync(() => root.render(drawn(PhoneProfileActions as never, PROFILE)))
  await pass(100)
  assert.equal(asks.length, 6)
  assert.deepEqual(friends(), ['cat'])
  flushSync(() => root.unmount())
})

for (const [what, next, sees] of [
  ['signing out', null, []],
  ['switching accounts', 'bob', ['dan']]
] as const) {
  test(`${what} between two tries never shows the friends of the account before`, async () => {
    failure = down
    void loadFollowing()
    await pass(300)
    failure = null
    become(next)
    const seen = new Set<string>()
    const stop = store.sub(followingAtom, () => friends()?.forEach((name) => seen.add(name)))
    await pass(20_000)
    stop()
    assert.deepEqual(friends(), sees)
    assert.deepEqual([...seen], sees)
  })

  test(`${what} with a second try still running drops its answer`, async () => {
    failure = down
    void loadFollowing()
    await settle()
    failure = null
    const held = hold()
    await pass(500)
    assert.equal(asks.length, 2)
    line = null
    become(next)
    await settle()
    await release(held)
    await pass(20_000)
    assert.deepEqual(friends(), sees)
    assert.equal(asks.length, next ? 3 : 2)
  })

  test(`${what} while everything fails shows nobody's friends`, async () => {
    await loadFollowing()
    assert.deepEqual(friends(), ['cat'])
    failure = down
    become(next)
    await pass(20_000)
    assert.deepEqual(friends(), next ? undefined : [])
    if (next) assert.doesNotMatch(profile(), /unfriend cat|add cat/)
  })
}

test('signing in after signing out asks for the new account', async () => {
  failure = down
  void loadFollowing()
  await pass(300)
  become(null)
  await pass(5_000)
  const out = asks.length
  failure = null
  become('bob')
  await pass(5_000)
  assert.equal(asks.length, out + 1)
  assert.deepEqual(friends(), ['dan'])
})

test('a login that changed in another tab: the answer is not taken for this account', async () => {
  failure = down
  void loadFollowing()
  await settle()
  failure = null
  const held = hold()
  await pass(500)
  who = 'bob'
  const asked = [...held]
  line = null
  tellLogin('in')
  store.set(viewerUnsureAtom, true)
  await release(asked)
  await pass(20_000)
  assert.equal(friends(), undefined)
  assert.equal(asks.length, 2)
  become('bob')
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.deepEqual(friends(), ['dan'])
})

test('a doubt about the login that ends well asks again', async () => {
  failure = down
  void loadFollowing()
  await settle()
  failure = null
  store.set(viewerUnsureAtom, true)
  await pass(20_000)
  assert.equal(asks.length, 1)
  store.set(viewerUnsureAtom, false)
  await pass(100)
  assert.deepEqual(friends(), ['cat'])
})

for (const [what, start] of [
  [
    'failed',
    async () => {
      failure = down
      await loadFollowing()
    }
  ],
  [
    'still running',
    async () => {
      hold()
      void loadFollowing()
      await settle()
    }
  ]
] as const) {
  test(`following and unfollowing with the list ${what} keeps the list unknown and the button right`, async () => {
    await start()
    assert.equal(await follow('eve'), true)
    await settle()
    assert.equal(friends(), undefined)
    assert.equal(pressed('eve'), true)
    assert.equal(pressed('cat'), false)
    assert.doesNotMatch(profile(), /add cat/)
    assert.equal(await unfollow('eve'), true)
    await settle()
    assert.equal(friends(), undefined)
    assert.equal(pressed('eve'), false)
    assert.doesNotMatch(profile(), /add cat/)
    await follow('eve')
    failure = null
    line = null
    await pass(21_000)
    assert.deepEqual(friends(), ['cat', 'eve'])
    assert.equal(pressed('eve'), true)
    assert.match(profile(), /unfriend cat/)
  })
}

test('a follow pressed while the list was unknown is not shown to the next account', async () => {
  failure = down
  await loadFollowing()
  await follow('eve')
  become('bob')
  await settle()
  assert.equal(pressed('eve'), false)
})

test('a follow answered after the account changed does not touch the list of the next account', async () => {
  await loadFollowing()
  const posts = (postLine = [] as (() => void)[])
  const following = follow('eve')
  await settle()
  become('bob')
  await settle()
  for (const go of posts) go()
  await following
  assert.deepEqual(friends(), ['dan'])
})

for (const [what, act, sees] of [
  ['a follow', () => follow('eve'), ['cat', 'eve']],
  ['an unfollow', () => unfollow('cat'), []]
] as const) {
  test(`a list asked for before ${what} does not undo it, and a newer ask follows`, async () => {
    await loadFollowing()
    const old = hold()
    void loadFollowing()
    await settle()
    const newer = hold()
    await act()
    await settle()
    assert.deepEqual(friends(), sees)
    for (const go of old) go()
    await settle()
    assert.deepEqual(friends(), sees)
    assert.equal(asks.length, 3)
    await release(newer)
    assert.deepEqual(friends(), sees)
    await pass(60_000)
    assert.equal(asks.length, 3)
  })

  test(`a list asked for while ${what} was on its way does not undo it`, async () => {
    await loadFollowing()
    friendsOf.ann = ['cat']
    const posts = (postLine = [] as (() => void)[])
    const acting = act()
    await settle()
    friendsOf.ann = ['cat']
    const old = hold()
    void loadFollowing()
    await settle()
    friendsOf.ann = [...sees]
    line = null
    for (const go of posts) go()
    await acting
    await release(old)
    assert.deepEqual(friends(), sees)
  })
}

test('an unfollow with no ask running makes none', async () => {
  await loadFollowing()
  await unfollow('cat')
  await pass(60_000)
  assert.deepEqual(friends(), [])
  assert.equal(asks.length, 1)
})

test('a list of friends that never answers is asked for again beside the first ask', async () => {
  hold()
  void loadFollowing()
  await pass(9_000)
  assert.equal(asks.length, 1)
  assert.equal(store.get(followingFailedAtom), false)
  line = null
  await pass(12_000)
  assert.equal(asks.length, 2)
  assert.deepEqual(friends(), ['cat'])
  assert.match(profile(), /unfriend cat/)
})

test('a search that never answers is asked again beside the first ask', async () => {
  hold()
  setSearchQuery('cat')
  await pass(9_000)
  assert.equal(asks.length, 1)
  line = null
  await pass(12_000)
  assert.equal(asks.length, 2)
  assert.match(results(), /id="result-cat"/)
})

for (const [what, start] of [
  ['the list of friends', () => void loadFollowing()],
  ['a search', () => setSearchQuery('cat')]
] as const) {
  test(`${what} on a dead connection gets five tries, the first one two asks, then is left alone until it is back`, async () => {
    hold()
    start()
    await pass(300_000)
    assert.equal(asks.length, 6)
    line = null
    link(false)
    link(true)
    await pass(100)
    assert.equal(asks.length, 7)
  })
}

test('a friend accepted while an older list is still loading is in the list', async () => {
  const old = hold()
  void loadFollowing()
  await settle()
  line = null
  const accepting = acceptRequest('7')
  await settle()
  await release(old)
  await accepting
  assert.deepEqual(friends(), ['cat', 'eve'])
  assert.equal(chat(), 'eve')
  assert.equal(asks.length, 2)
  await pass(60_000)
  assert.equal(asks.length, 2)
})

test('a friend accepted with no list loading asks for the list once', async () => {
  await loadFollowing()
  await acceptRequest('7')
  assert.deepEqual(friends(), ['cat', 'eve'])
  assert.equal(chat(), 'eve')
  await pass(60_000)
  assert.equal(asks.length, 2)
})

test('a friend accepted while the list fails shows once the list is back', async () => {
  const old = hold()
  void loadFollowing()
  await settle()
  line = null
  failure = down
  const accepting = acceptRequest('7')
  await settle()
  await release(old)
  await accepting
  assert.equal(friends(), undefined)
  assert.equal(chat(), 'eve')
  failure = null
  await pass(5_000)
  assert.deepEqual(friends(), ['cat', 'eve'])
})

for (const [next, list] of [
  ['bob', ['dan']],
  [null, []]
] as const) {
  const to = next ? 'another account' : 'nobody'
  test(`an accept answered after a switch to ${to} asks for no list and opens no chat`, async () => {
    await loadFollowing()
    const posts = (postLine = [] as (() => void)[])
    const accepting = acceptRequest('7')
    await settle()
    const held = hold()
    become(next)
    await settle()
    const before = asks.length
    for (const go of posts) go()
    await settle()
    await release(held)
    await accepting
    await pass(60_000)
    assert.deepEqual(friends(), list)
    assert.equal(chat(), null)
    assert.equal(asks.length, before)
  })

  test(`a list asked for by an accept and answered after a switch to ${to} is dropped and opens no chat`, async () => {
    await loadFollowing()
    const held = hold()
    const accepting = acceptRequest('7')
    await settle()
    line = null
    become(next)
    await settle()
    const before = asks.length
    await release(held)
    await accepting
    await pass(60_000)
    assert.deepEqual(friends(), list)
    assert.equal(chat(), null)
    assert.equal(asks.length, before)
  })
}
