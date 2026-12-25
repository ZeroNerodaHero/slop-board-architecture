import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')

const nothing = () => undefined
const kept = new Map<string, string>()
const heard = new EventTarget()
Object.assign(globalThis, {
  __BUILD__: 'test',
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  window: Object.assign(heard, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: nothing, remove: nothing, toggle: nothing }, style: { setProperty: nothing }, dataset: {} } })
})

type Answer = () => Response
const json = (body: unknown, status = 200): Answer => () => Response.json(body, { status })
const NOBODY = json({ id: null, name: null, renamed_at: null, has_password: null, oauth_verified: null, held: [] })
const who = (name: string) => json({ id: `id-${name}`, name, renamed_at: null, has_password: true, oauth_verified: false, held: [] })
const down: Answer = () => {
  throw new TypeError('failed to fetch')
}

let answer = who('ann')
let held: (() => void)[] | null = null
let asks = 0
globalThis.fetch = (async (input: string | URL | Request) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  if (path === '/api/login') answer = who('bob')
  if (path === '/api/login') return Response.json({ name: 'bob' })
  if (path === '/api/logout') return new Response(null, { status: 204 })
  if (path === '/api/shield/config') return Response.json({ enabled: { keys: true, passkeys: false, link: false, dms: false, optin: false }, allowed: true })
  if (path === '/api/shield/me') return Response.json({ error: 'not logged in' }, { status: 401 })
  if (path !== '/api/me') return Response.json({})
  asks++
  const said = answer
  const line = held
  if (line) await new Promise<void>((go) => line.push(go))
  return said()
}) as typeof fetch

Object.assign(globalThis, { indexedDB: {} })
const { store } = await import('../src/infra/store.ts')
const { login, logout, meAtom, myIdAtom, newLogin, reloadMe, sessionGone, signOutIfGone } = await import('../src/infra/atoms/auth-atoms.ts')
const { loadShield } = await import('../src/infra/atoms/shield-atoms.ts')
const { followLogin } = await import('../src/infra/atoms/profile-atoms.ts')
const { afterOauthDone } = await import('../src/app/auth/oauth-done.ts')
followLogin()

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const names = () => [store.get(meAtom), store.get(myIdAtom)]
const ANN = ['ann', 'id-ann']
const GONE = [null, null]
let marks = 0
const signedInElsewhere = () => {
  kept.set('login-mark', `${Date.now()}.t${++marks} 0`)
  heard.dispatchEvent(new Event('storage'))
}

beforeEach(async () => {
  held = null
  answer = who('ann')
  await reloadMe()
  await settle()
  assert.deepEqual(names(), ANN)
  asks = 0
})

test('a tab whose login was ended elsewhere signs out', async () => {
  answer = NOBODY
  assert.equal(await signOutIfGone(), true)
  assert.deepEqual(names(), GONE)
})

for (const [what, said] of [
  ['a network error', down],
  ['a 500', json({ error: 'down' }, 500)],
  ['a 502 with no name in it', json({ name: null }, 502)],
  ['a 503', json({ error: 'down' }, 503)],
  ['a 429', json({ error: 'slow down' }, 429)],
  ['a page that is not an answer', () => new Response('<html></html>')],
  ['an empty answer', () => new Response('')],
  ['an answer that says nothing about a name', json({})],
  ['an answer with the name', who('ann')]
] as const) {
  test(`${what} never signs anyone out`, async () => {
    answer = said
    assert.equal(await signOutIfGone(), false)
    assert.deepEqual(names(), ANN)
    assert.equal(asks, 1)
  })
}

test('a signed-out visitor is not asked about', async () => {
  answer = NOBODY
  await reloadMe()
  asks = 0
  const seen: unknown[] = []
  const stop = store.sub(meAtom, () => seen.push(store.get(meAtom)))
  assert.equal(await signOutIfGone(), false)
  stop()
  assert.deepEqual([names(), seen, asks], [GONE, [], 0])
})

test('a page still loading is not signed out', async () => {
  answer = NOBODY
  store.set(meAtom, undefined)
  assert.equal(await signOutIfGone(), false)
  assert.equal(store.get(meAtom), undefined)
})

for (const [what, change, then] of [
  ['signing in as someone else', () => login('bob', 'password'), ['bob', 'id-bob']],
  [
    'an outside sign-in',
    () => {
      answer = who('bob')
      return newLogin()
    },
    ['bob', 'id-bob']
  ],
  [
    'another tab signing in to the same account',
    async () => {
      answer = who('ann')
      signedInElsewhere()
    },
    ANN
  ],
  [
    'another tab switching account',
    async () => {
      answer = who('bob')
      signedInElsewhere()
    },
    ['bob', 'id-bob']
  ],
  [
    'signing out and in again',
    async () => {
      await logout()
      await login('bob', 'password')
    },
    ['bob', 'id-bob']
  ]
] as const) {
  test(`an old answer never signs anyone out after ${what}`, async () => {
    answer = NOBODY
    const line: (() => void)[] = []
    held = line
    const asked = signOutIfGone()
    held = null
    await change()
    await settle()
    assert.deepEqual(names(), then)
    line.forEach((go) => go())
    assert.equal(await asked, false)
    await settle()
    assert.deepEqual(names(), then)
  })
}

test('an outside sign-in that left you signed out shows that it failed', async () => {
  answer = NOBODY
  await newLogin()
  assert.equal(await afterOauthDone(!!store.get(meAtom), sessionGone), 'failed')
})

for (const [what, said] of [
  ['the network is down', down],
  ['the server is down', json({ error: 'down' }, 503)]
] as const) {
  test(`an outside sign-in is tried again while ${what}`, async () => {
    answer = said
    await newLogin()
    assert.equal(await afterOauthDone(!!store.get(meAtom), sessionGone), 'retry')
  })
}

test('an outside sign-in is tried again when an old answer comes after signing in', async () => {
  answer = NOBODY
  await newLogin()
  const line: (() => void)[] = []
  held = line
  const next = afterOauthDone(!!store.get(meAtom), sessionGone)
  held = null
  await login('bob', 'password')
  line.forEach((go) => go())
  assert.equal(await next, 'retry')
  assert.equal(store.get(meAtom), 'bob')
})

test('private messages refused for a login that ended sign the tab out', async () => {
  answer = NOBODY
  await loadShield()
  assert.deepEqual(names(), GONE)
})

test('private messages refused while the server is down sign nobody out', async () => {
  answer = json({ error: 'down' }, 503)
  await loadShield()
  assert.deepEqual(names(), ANN)
})
