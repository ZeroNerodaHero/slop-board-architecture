import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0]
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found
  }
})
await import('./alias.ts')

type Me = { id: string | null; name: string | null }
const ANN: Me = { id: 'id-ann', name: 'ann' }
const BOB: Me = { id: 'id-bob', name: 'bob' }
const NOBODY: Me = { id: null, name: null }

const kept = new Map<string, string>()
const localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => {
    kept.set(key, value)
    tell('storage')
  },
  removeItem: (key: string) => void kept.delete(key)
}
let heard = new EventTarget()
let page = new EventTarget()
const tell = (type: string) => heard.dispatchEvent(new Event(type))
const window = { addEventListener: (type: string, run: () => void) => heard.addEventListener(type, run), location: { href: 'http://localhost/' }, localStorage }
const document = { visibilityState: 'visible', addEventListener: (type: string, run: () => void) => page.addEventListener(type, run) }
const reports: string[] = []
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: (_: string, body: string) => reports.push(body) > 0 } })
Object.assign(globalThis, { window, document, localStorage, location: new URL('http://localhost/'), __BUILD__: 'test' })

const says = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const cut = (): Response => {
  throw new TypeError('failed to fetch')
}
const FAILURES: [string, () => Response][] = [
  ['a cut connection', cut],
  ['a 503', () => says(503, { error: 'down' })],
  ['a 502 page', () => new Response('<html></html>', { status: 502 })],
  ['a 429', () => says(429, { error: 'slow down', retry_after: 1 })],
  ['a page that is not an answer', () => new Response('<html></html>')]
]

let cookie = NOBODY
let failure: (() => Response) | null = null
let asks: number[] = []
let profiles = 0
let follows: string[] = []
let line: (() => void)[] | null = null

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url === '/api/login') {
    cookie = (JSON.parse(String(init?.body)) as { name: string }).name === 'bob' ? BOB : ANN
    return says(200, { name: cookie.name })
  }
  if (url.startsWith('/api/logout')) {
    cookie = NOBODY
    return new Response(null, { status: 204 })
  }
  if (url.startsWith('/api/users/')) profiles++
  if (/follow/.test(url) && init?.method !== 'GET') follows.push(`${init?.method} ${url}`)
  if (url === '/api/name') {
    cookie = { ...cookie, name: (JSON.parse(String(init?.body)) as { name: string }).name }
    return says(200, { ...cookie, renamed_at: null })
  }
  if (url !== '/api/me') return says(200, {})
  asks.push(Date.now())
  const said = cookie
  const failed = failure
  const waiting = line
  if (waiting)
    await new Promise<void>((go, stop) => {
      waiting.push(go)
      init?.signal?.addEventListener('abort', () => stop(init.signal!.reason))
    })
  return failed ? failed() : says(200, said)
}) as typeof fetch

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const pass = async (ms: number) => {
  const step = ms > 60_000 ? 1_000 : 50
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

let count = 0
async function start(who: Me, down: (() => Response) | null = null) {
  cookie = who
  failure = down
  const tab = `?tab=r${count++}`
  const src = (file: string) => import(new URL(`../src/infra/${file}${tab}`, import.meta.url).href)
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts')
  const profile = (await src('atoms/profile-atoms.ts')) as typeof import('../src/infra/atoms/profile-atoms.ts')
  const friends = (await src('atoms/follow-atoms.ts')) as typeof import('../src/infra/atoms/follow-atoms.ts')
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts')
  profile.followLogin()
  auth.askOnReturn?.()
  const names: (string | null | undefined)[] = []
  store.sub(auth.meAtom, () => names.push(store.get(auth.meAtom)))
  let asked = false
  const loaded = auth.loadMe().then(() => void (asked = true))
  await settle()
  return { auth, friends, note: () => store.get(friends.followNoteAtom), names, loaded, asked: () => asked, me: () => store.get(auth.meAtom), id: () => store.get(auth.myIdAtom) }
}
async function open(who: Me, down: (() => Response) | null = null) {
  const one = await start(who, down)
  await one.loaded
  await settle()
  return one
}
async function openHung(who: Me) {
  const first: (() => void)[] = []
  line = first
  const one = await start(who)
  line = null
  assert.deepEqual([one.me(), asks.length], [undefined, 1])
  return { ...one, first }
}
async function openMissed(who: Me, down: () => Response = cut) {
  const one = await open(who, down)
  await one.auth.loadMe()
  await settle()
  assert.deepEqual([one.me(), asks.length], [null, 2])
  return one
}

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 })
  kept.clear()
  heard = new EventTarget()
  page = new EventTarget()
  document.visibilityState = 'visible'
  asks = []
  reports.length = 0
  profiles = 0
  follows = []
  failure = null
  line = null
  delete (window as { __bootMe?: Promise<Response> }).__bootMe
})
afterEach(() => mock.timers.reset())

for (const [what, down] of FAILURES) {
  test(`the name comes back without a reload after two failed asks: ${what}`, async () => {
    const one = await openMissed(ANN, down)
    failure = null
    await pass(5_000)
    assert.deepEqual([one.me(), one.id(), one.names], ['ann', 'id-ann', [null, 'ann']])
    assert.equal(asks.length, 3)
    assert.ok(profiles > 0)
    await pass(300_000)
    assert.equal(asks.length, 3)
  })
}

test('an api that stays down is asked less and less, then left alone', async () => {
  const one = await openMissed(ANN, () => says(503, { error: 'down' }))
  await pass(600_000)
  assert.equal(asks.length, 10)
  const waits = asks.slice(2).map((at, i) => at - asks[i + 1]!)
  waits.forEach((ms, i) => assert.ok(ms >= Math.min(30_000, 500 * 2 ** i), `${waits}`))
  assert.deepEqual([one.me(), one.names], [null, [null]])
  assert.equal(reports.length, 1)
})

test('a 429 is left alone for as long as it says', async () => {
  const one = await openMissed(ANN, () => says(429, { error: 'slow down', retry_after: 40 }))
  tell('online')
  tell('focus')
  await pass(39_000)
  assert.equal(asks.length, 2)
  failure = null
  await pass(3_000)
  assert.deepEqual([one.me(), asks.length], ['ann', 3])
})

test('nobody is a final answer', async () => {
  const one = await open(NOBODY)
  tell('online')
  tell('focus')
  await pass(300_000)
  assert.deepEqual([one.me(), asks.length], [null, 1])
})

test('nobody after a failed ask is a final answer', async () => {
  const one = await openMissed(NOBODY)
  failure = null
  await pass(5_000)
  tell('online')
  await pass(300_000)
  assert.deepEqual([one.me(), one.names, asks.length], [null, [null], 3])
})

for (const status of [401, 403]) {
  test(`a ${status} is a final answer`, async () => {
    const one = await open(ANN, () => says(status, { error: 'no' }))
    tell('online')
    await pass(300_000)
    assert.deepEqual([one.me(), asks.length], [null, 1])
  })
}

for (const [what, wake] of [
  ['the network', () => tell('online')],
  ['the window', () => tell('focus')],
  ['the back button', () => tell('pageshow')],
  ['the tab', () => page.dispatchEvent(new Event('visibilitychange'))]
] as const) {
  test(`asks again after it gave up when it comes back: ${what}`, async () => {
    const one = await openMissed(ANN)
    await pass(600_000)
    assert.equal(asks.length, 10)
    document.visibilityState = 'hidden'
    wake()
    await pass(1_000)
    assert.equal(asks.length, 10)
    document.visibilityState = 'visible'
    failure = null
    wake()
    await pass(50)
    assert.deepEqual([one.me(), asks.length], ['ann', 11])
  })
}

test('coming back over and over does not hammer an api that is down', async () => {
  await openMissed(ANN)
  await pass(600_000)
  asks = []
  for (let i = 0; i < 600; i++) {
    tell('focus')
    page.dispatchEvent(new Event('visibilitychange'))
    await pass(100)
  }
  assert.ok(asks.length <= 31, `${asks.length} asks in a minute`)
  asks = []
  await pass(600_000)
  assert.ok(asks.length <= 7, `${asks.length} asks after it`)
})

test('a late answer never overwrites a sign-in here', async () => {
  const one = await openMissed(ANN)
  const held: (() => void)[] = []
  line = held
  failure = null
  await pass(1_000)
  assert.equal(held.length, 1)
  line = null
  assert.equal(await one.auth.login('bob', 'password'), true)
  await release(held)
  await pass(300_000)
  assert.deepEqual([one.me(), one.id(), one.names], ['bob', 'id-bob', [null, 'bob']])
})

test('a late failure never overwrites a sign-in here', async () => {
  const one = await openMissed(ANN)
  const held: (() => void)[] = []
  line = held
  await pass(1_000)
  line = null
  failure = null
  await one.auth.login('bob', 'password')
  asks = []
  await release(held)
  await pass(300_000)
  assert.deepEqual([one.me(), one.id(), asks.length], ['bob', 'id-bob', 0])
})

test('a late answer never overwrites a login that came from another page', async () => {
  const one = await openMissed(NOBODY)
  const held: (() => void)[] = []
  line = held
  failure = null
  await pass(1_000)
  line = null
  cookie = BOB
  await one.auth.newLogin()
  await release(held)
  await pass(300_000)
  assert.deepEqual([one.me(), one.id(), one.names], ['bob', 'id-bob', [null, 'bob']])
})

test('a late failure never overwrites a login that came from another page', async () => {
  const one = await openMissed(NOBODY)
  const held: (() => void)[] = []
  line = held
  await pass(1_000)
  assert.equal(held.length, 1)
  line = null
  failure = null
  cookie = BOB
  await one.auth.newLogin()
  await release(held)
  assert.deepEqual([one.me(), one.id(), one.names], ['bob', 'id-bob', [null, 'bob']])
})

test('a late answer never overwrites a sign-out in another tab', async () => {
  const two = await open(ANN)
  asks = []
  const one = await openMissed(ANN)
  const held: (() => void)[] = []
  line = held
  failure = null
  await pass(1_000)
  assert.equal(held.length, 1)
  line = null
  await two.auth.logout()
  await release(held)
  await pass(300_000)
  assert.deepEqual([one.me(), one.id(), two.me()], [null, null, null])
  assert.ok(!one.names.includes('ann'))
})

for (const heardOf of [true, false]) {
  test(`a late answer never overwrites an account switch in another tab: ${heardOf ? 'heard' : 'asleep'}`, async () => {
    const one = await openMissed(ANN)
    const held: (() => void)[] = []
    line = held
    failure = null
    await pass(1_000)
    assert.equal(held.length, 1)
    line = null
    cookie = BOB
    kept.set('login-mark', `${Date.now()}.x 0`)
    if (heardOf) tell('storage')
    await release(held)
    await pass(5_000)
    assert.deepEqual([one.me(), one.id(), one.names], ['bob', 'id-bob', [null, 'bob']])
  })
}

test('a switch in another tab while it waits shows the new account only', async () => {
  const one = await openMissed(ANN)
  cookie = BOB
  kept.set('login-mark', `${Date.now()}.x 0`)
  tell('storage')
  failure = null
  await pass(5_000)
  assert.deepEqual(one.names, [null, 'bob'])
})

test('signing out after the name came back stays signed out', async () => {
  const one = await openMissed(ANN)
  failure = null
  await pass(5_000)
  assert.equal(one.me(), 'ann')
  await one.auth.logout()
  tell('online')
  await pass(300_000)
  assert.deepEqual([one.me(), one.id(), one.names], [null, null, [null, 'ann', null]])
})

test('a refresh that fails for someone signed in brings the name back too', async () => {
  const one = await open(ANN)
  failure = cut
  await one.auth.reloadMe()
  assert.equal(one.me(), null)
  failure = null
  await pass(5_000)
  assert.deepEqual([one.me(), one.id()], ['ann', 'id-ann'])
})

test('a follow pressed while it waits shares the ask and stops the timer', async () => {
  const one = await openMissed(ANN)
  failure = null
  await Promise.all([one.auth.loadMe(), one.auth.loadMe()])
  assert.deepEqual([one.me(), asks.length], ['ann', 3])
  await pass(300_000)
  assert.equal(asks.length, 3)
})

for (const early of [false, true]) {
  const which = early ? "the early one from the page's head" : 'the first ask'
  test(`${which} is given up after 10 seconds and asked again`, async () => {
    if (early) Object.assign(window, { __bootMe: new Promise<Response>(() => undefined) })
    line = []
    const one = await start(ANN)
    line = null
    assert.equal(asks.length, early ? 0 : 1)
    asks = []
    await pass(9_900)
    assert.deepEqual([one.me(), one.asked(), asks.length], [undefined, false, 0])
    await pass(2_000)
    assert.deepEqual([one.me(), one.id(), one.names, one.asked(), asks.length], ['ann', 'id-ann', ['ann'], true, 1])
    assert.ok(profiles > 0)
    await pass(300_000)
    assert.equal(asks.length, 1)
  })
}

test('an ask that is answered in time is not asked again', async () => {
  const one = await openHung(ANN)
  await pass(9_900)
  await release(one.first)
  await pass(300_000)
  assert.deepEqual([one.names, asks.length], [['ann'], 1])
})

test('asks that all hang never look signed out, and coming back asks again', async () => {
  const one = await openHung(ANN)
  line = []
  await pass(900_000)
  assert.deepEqual([one.me(), one.names, asks.length], [undefined, [], 10])
  line = null
  tell('focus')
  await pass(3_000)
  assert.deepEqual([one.names, asks.length], [['ann'], 11])
})

test('a slow first answer still counts while the next ask hangs', async () => {
  const one = await openHung(ANN)
  line = []
  await pass(12_000)
  assert.equal(asks.length, 2)
  await release(one.first)
  assert.deepEqual([one.me(), one.id()], ['ann', 'id-ann'])
  await pass(300_000)
  assert.deepEqual([one.names, asks.length], [['ann'], 2])
})

test('a slow first answer is not undone when the next ask fails', async () => {
  const one = await openHung(ANN)
  const second: (() => void)[] = []
  line = second
  failure = cut
  await pass(12_000)
  assert.equal(second.length, 1)
  await release(one.first)
  await release(second)
  await pass(300_000)
  assert.deepEqual([one.names, asks.length], [['ann'], 2])
})

test('a slow first answer never undoes a newer one', async () => {
  const one = await openHung(ANN)
  cookie = NOBODY
  await pass(12_000)
  assert.deepEqual(one.names, [null])
  await release(one.first)
  await pass(300_000)
  assert.deepEqual([one.me(), one.id(), one.names, asks.length], [null, null, [null], 2])
})

test('the next ask has the last word over a slow first answer', async () => {
  const one = await openHung(ANN)
  const second: (() => void)[] = []
  line = second
  cookie = NOBODY
  await pass(12_000)
  await release(one.first)
  await release(second)
  assert.deepEqual([one.me(), one.id()], [null, null])
})

for (const slow of [false, true]) {
  const when = slow ? 'after the limit' : 'before the limit'
  test(`a hung first ask never overwrites a sign-in here: ${when}`, async () => {
    const one = await openHung(ANN)
    line = []
    if (slow) await pass(12_000)
    line = null
    assert.equal(await one.auth.login('bob', 'password'), true)
    asks = []
    await pass(12_000)
    await release(one.first)
    await pass(300_000)
    assert.deepEqual([one.me(), one.id(), one.names, asks.length], ['bob', 'id-bob', ['bob'], 0])
  })

  test(`a hung first ask never brings back an account that signed out in another tab: ${when}`, async () => {
    const two = await open(ANN)
    asks = []
    const one = await openHung(ANN)
    line = []
    if (slow) await pass(12_000)
    line = null
    await two.auth.logout()
    await pass(12_000)
    await release(one.first)
    await pass(300_000)
    assert.deepEqual([one.me(), one.id(), two.me()], [null, null, null])
    assert.ok(!one.names.includes('ann'))
  })

  for (const heardOf of [true, false]) {
    test(`a hung first ask never shows the account before a switch: ${when}, ${heardOf ? 'heard' : 'asleep'}`, async () => {
      const one = await openHung(ANN)
      line = []
      if (slow) await pass(12_000)
      cookie = BOB
      kept.set('login-mark', `${Date.now()}.x 0`)
      if (heardOf) tell('storage')
      await pass(12_000)
      await release(one.first)
      await pass(30_000)
      assert.deepEqual([one.me(), one.id(), one.names], ['bob', 'id-bob', ['bob']])
    })
  }
}

test('a hung first ask never overwrites a login that came from another page', async () => {
  const one = await openHung(ANN)
  cookie = BOB
  line = []
  void one.auth.newLogin()
  await pass(12_000)
  await release(one.first)
  await pass(15_000)
  assert.deepEqual([one.me(), one.id(), one.names], ['bob', 'id-bob', ['bob']])
})

test('a refresh that hangs keeps the name, and its slow answer counts', async () => {
  const one = await open(ANN)
  const held: (() => void)[] = []
  line = held
  cookie = { id: 'id-ann', name: 'anna' }
  void one.auth.reloadMe()
  await pass(9_900)
  assert.equal(held.length, 1)
  await pass(2_000)
  assert.deepEqual([one.me(), held.length], ['ann', 2])
  await release([held[0]!])
  assert.deepEqual(one.names, ['ann', 'anna'])
})

test('a refresh that hangs never undoes a new name', async () => {
  const one = await open(ANN)
  const held: (() => void)[] = []
  line = held
  void one.auth.reloadMe()
  await pass(12_000)
  line = null
  assert.equal(await one.auth.renameMe('anna', 'password'), true)
  await release([held[0]!])
  assert.equal(one.me(), 'anna')
})

test('signing out while a refresh hangs stays signed out', async () => {
  const one = await open(ANN)
  const held: (() => void)[] = []
  line = held
  void one.auth.reloadMe()
  await pass(12_000)
  line = null
  assert.equal(await one.auth.logout(), true)
  await release(held)
  await pass(300_000)
  assert.deepEqual([one.me(), one.id(), one.names], [null, null, ['ann', null]])
})

test('a name that is not known yet is not taken for another account', async () => {
  const one = await openHung(ANN)
  line = []
  await pass(10_050)
  let same: boolean | null | undefined
  void one.auth.sameViewer().then((is) => (same = is))
  await pass(9_950)
  line = null
  cookie = ANN
  await pass(1_000)
  assert.notEqual(same, false)
})

for (const refreshes of [1, 2]) {
  test(`a refresh answered in time never undoes a new name: ${refreshes === 1 ? 'the refresh' : 'the ask after a hung one'}`, async () => {
    const one = await open(ANN)
    const held: (() => void)[] = []
    line = held
    void one.auth.reloadMe()
    if (refreshes === 2) await pass(12_000)
    assert.equal(held.length, refreshes)
    line = null
    assert.equal(await one.auth.renameMe('anna', 'password'), true)
    await release(held)
    await pass(300_000)
    assert.deepEqual([one.me(), one.id(), one.names], ['anna', 'id-ann', ['ann', 'anna']])
  })
}

test('the ask after a slow first answer never undoes a new name', async () => {
  const one = await openHung(ANN)
  const second: (() => void)[] = []
  line = second
  await pass(12_000)
  assert.equal(second.length, 1)
  await release(one.first)
  assert.equal(await one.auth.renameMe('anna', 'password'), true)
  await release(second)
  await pass(300_000)
  assert.deepEqual([one.me(), one.names], ['anna', ['ann', 'anna']])
})

for (const [what, down] of [...FAILURES, ['a 401', () => says(401, { error: 'no' })]] as typeof FAILURES) {
  test(`a refresh that fails after a rename keeps the new name: ${what}`, async () => {
    const one = await open(ANN)
    const held: (() => void)[] = []
    line = held
    failure = down
    void one.auth.reloadMe()
    await settle()
    line = null
    failure = null
    assert.equal(await one.auth.renameMe('anna', 'password'), true)
    await release(held)
    await pass(300_000)
    assert.deepEqual([one.me(), one.names], ['anna', ['ann', 'anna']])
  })
}

test('a refresh that hangs through a rename still ends, and the next one counts', async () => {
  const one = await open(ANN)
  line = []
  let ended = false
  void one.auth.reloadMe().then(() => (ended = true))
  line = null
  assert.equal(await one.auth.renameMe('anna', 'password'), true)
  await pass(12_000)
  assert.deepEqual([one.me(), ended], ['anna', true])
  cookie = { id: 'id-ann', name: 'annette' }
  await one.auth.reloadMe()
  assert.deepEqual(one.names, ['ann', 'anna', 'annette'])
})

const GUEST_LIST = JSON.stringify([{ name: 'cat', at: '2026-01-01T00:00:00.000Z' }])

for (const [press, name, note] of [
  ['follow', 'bob', 'not followed: could not reach the server'],
  ['unfollow', 'cat', 'not unfollowed: could not reach the server']
] as const) {
  test(`${press} while the name is unknown touches nothing and says so`, async () => {
    kept.set('follows', GUEST_LIST)
    const one = await openHung(ANN)
    line = []
    const pressed = one.friends[press](name)
    await pass(10_050)
    assert.equal(one.me(), undefined)
    assert.deepEqual([await pressed, one.note(), kept.get('follows'), follows], [false, note, GUEST_LIST, []])
  })

  test(`${press} while another tab switches account touches nothing and says so`, async () => {
    kept.set('follows', GUEST_LIST)
    const one = await open(ANN)
    const held: (() => void)[] = []
    line = held
    void one.auth.reloadMe()
    const pressed = one.friends[press](name)
    void one.auth.askWhoAfresh()
    held[0]!()
    await settle()
    assert.equal(one.me(), undefined)
    assert.deepEqual([await pressed, one.note(), kept.get('follows'), follows], [false, note, GUEST_LIST, []])
  })

  test(`${press} waits for a slow name and reaches the account`, async () => {
    kept.set('follows', GUEST_LIST)
    const one = await openHung(ANN)
    const pressed = one.friends[press](name)
    await pass(5_000)
    await release(one.first)
    assert.deepEqual([await pressed, one.note(), kept.get('follows'), follows.length], [true, '', GUEST_LIST, 1])
  })

  test(`${press} of a guest stays in this browser`, async () => {
    kept.set('follows', GUEST_LIST)
    const one = await open(NOBODY)
    assert.deepEqual([await one.friends[press](name), one.note(), follows], [true, '', []])
    const names = (JSON.parse(kept.get('follows')!) as { name: string }[]).map((f) => f.name)
    assert.deepEqual(names, press === 'follow' ? ['bob', 'cat'] : [])
  })
}
