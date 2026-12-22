import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0]
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found
  }
})
await import('./alias.ts')

const KEY = 'login-mark'
const kept = new Map<string, string>()
let asleep = false
let broken = false
let heard = new EventTarget()
let page = new EventTarget()
const tell = (type: string) => heard.dispatchEvent(new Event(type))
const localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (broken) throw new Error('full')
    kept.set(key, value)
    if (!asleep) tell('storage')
  },
  removeItem: (key: string) => void kept.delete(key)
}
const window = { addEventListener: (type: string, run: () => void) => heard.addEventListener(type, run), location: { href: 'http://localhost/' } } as Record<string, unknown>
const document = { visibilityState: 'visible', addEventListener: (type: string, run: () => void) => page.addEventListener(type, run) }
Object.assign(globalThis, { window, document, localStorage, __BUILD__: 'test' })

type Me = { id: string | null; name: string | null }
const ANN: Me = { id: 'id-ann', name: 'ann' }
const BOB: Me = { id: 'id-bob', name: 'bob' }
const NOBODY: Me = { id: null, name: null }
let cookie = NOBODY
let failing = ''
let asks: string[] = []
let held: { url: string; go: () => void }[] | null = null

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  asks.push(url)
  if (failing && url.startsWith(failing)) throw new TypeError('failed to fetch')
  if (url === '/api/login') cookie = (JSON.parse(String(init?.body)) as { name: string }).name === 'bob' ? BOB : ANN
  if (url === '/api/logout' || url === '/api/logout-all' || url === '/api/logout/all') cookie = NOBODY
  const body = JSON.stringify(url === '/api/name' ? { name: 'anna', renamed_at: null } : cookie)
  const line = held
  if (line) await new Promise<void>((go) => line.push({ url, go }))
  return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}

let count = 0
async function open(who: Me) {
  cookie = who
  const tab = `?tab=t${count++}`
  const src = (file: string) => import(new URL(`../src/infra/${file}${tab}`, import.meta.url).href)
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts')
  const profile = (await src('atoms/profile-atoms.ts')) as typeof import('../src/infra/atoms/profile-atoms.ts')
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts')
  profile.followLogin?.()
  const names: (string | null | undefined)[] = []
  store.sub(auth.meAtom, () => names.push(store.get(auth.meAtom)))
  const loaded = auth.loadMe()
  if (!held) await loaded
  await settle()
  return { auth, names, me: () => store.get(auth.meAtom), id: () => store.get(auth.myIdAtom) }
}

beforeEach(() => {
  kept.clear()
  heard = new EventTarget()
  page = new EventTarget()
  asleep = false
  broken = false
  cookie = NOBODY
  failing = ''
  asks = []
  held = null
  delete window.__bootMe
})

for (const [name, leave] of [
  ['log out', 'logout'],
  ['log out all', 'logoutAll']
] as const) {
  test(`signing out reaches the other tabs of this browser: ${name}`, async () => {
    const one = await open(ANN)
    const two = await open(ANN)
    assert.deepEqual([one.me(), two.me()], ['ann', 'ann'])
    await one.auth[leave]()
    await settle()
    assert.deepEqual([one.me(), two.me(), two.id()], [null, null, null])
  })
}

test('signing out reaches the other tabs of this browser: no answer', async () => {
  const one = await open(ANN)
  const two = await open(ANN)
  failing = '/api/'
  await one.auth.logout()
  await settle()
  assert.deepEqual([one.me(), two.me()], [null, null])
})

for (const [name, wake] of [
  ['shown again', () => page.dispatchEvent(new Event('visibilitychange'))],
  ['restored by the back button', () => tell('pageshow')]
] as const) {
  test(`signing out reaches the other tabs of this browser: ${name}`, async () => {
    const one = await open(ANN)
    const two = await open(ANN)
    asleep = true
    await one.auth.logout()
    await settle()
    assert.equal(two.me(), 'ann')
    wake()
    await settle()
    assert.equal(two.me(), null)
    wake()
    await settle()
    assert.deepEqual(two.names, ['ann', undefined, null])
  })
}

test('signing out reaches the other tabs of this browser: asleep, then another name', async () => {
  const one = await open(ANN)
  const two = await open(ANN)
  asleep = true
  await one.auth.logout()
  await one.auth.login('bob', 'password')
  tell('pageshow')
  await settle()
  assert.deepEqual(two.names, ['ann', undefined, 'bob'])
  assert.equal(two.id(), 'id-bob')
})

test('signing in leaves the other tabs of this browser signed in', async () => {
  const one = await open(NOBODY)
  const two = await open(ANN)
  await one.auth.login('ann', 'password')
  tell('pageshow')
  page.dispatchEvent(new Event('visibilitychange'))
  await settle()
  assert.deepEqual([one.me(), two.me(), two.names, two.auth.viewerIs('ann')], ['ann', 'ann', ['ann'], true])
})

for (const [name, asks] of [
  ['open', false],
  ['asleep', true]
] as const) {
  test(`signing out reaches the other tabs of this browser: another name, ${name}`, async () => {
    const one = await open(NOBODY)
    const two = await open(ANN)
    asleep = asks
    await one.auth.login('bob', 'password')
    if (asks) page.dispatchEvent(new Event('visibilitychange'))
    await settle()
    assert.deepEqual([two.me(), two.id()], ['bob', 'id-bob'])
    assert.deepEqual(two.names, ['ann', undefined, 'bob'])
  })
}

test('signing out reaches the other tabs of this browser: asks again until it knows the name', async () => {
  const one = await open(NOBODY)
  const two = await open(ANN)
  held = []
  const signing = one.auth.login('bob', 'password')
  failing = '/api/me'
  held.forEach((ask) => ask.go())
  held = null
  await signing
  await settle()
  assert.deepEqual([two.me(), two.auth.viewerIs('ann')], ['ann', false])
  failing = ''
  await new Promise((done) => setTimeout(done, 600))
  await settle()
  assert.deepEqual([two.me(), two.auth.viewerIs('bob')], ['bob', true])
})

test('signing in leaves a signed out tab as it is', async () => {
  const one = await open(NOBODY)
  const two = await open(NOBODY)
  await one.auth.login('ann', 'password')
  await settle()
  assert.deepEqual([one.me(), two.me(), two.names], ['ann', null, [null]])
})

test('a tab opened after signing out keeps its own sign-in', async () => {
  const one = await open(ANN)
  await one.auth.logout()
  const two = await open(ANN)
  tell('pageshow')
  await settle()
  assert.deepEqual(two.names, ['ann'])
})

test('signing out reaches the other tabs of this browser: while it asks for the name', async () => {
  const one = await open(ANN)
  const line: { url: string; go: () => void }[] = []
  held = line
  const two = await open(ANN)
  held = null
  assert.equal(two.me(), undefined)
  await one.auth.logout()
  line.forEach((ask) => ask.go())
  await settle()
  assert.deepEqual([two.me(), two.id()], [null, null])
})

test('signing out reaches the other tabs of this browser: while it renames', async () => {
  const one = await open(ANN)
  const two = await open(ANN)
  const line: { url: string; go: () => void }[] = []
  held = line
  const renamed = two.auth.renameMe('anna', 'password')
  held = null
  await one.auth.logout()
  line.forEach((ask) => ask.go())
  assert.equal(await renamed, false)
  await settle()
  assert.equal(two.me(), null)
})

test('signing out reaches the other tabs of this browser: while it signs in', async () => {
  const one = await open(ANN)
  const two = await open(ANN)
  asleep = true
  await one.auth.logout()
  const line: { url: string; go: () => void }[] = []
  held = line
  tell('pageshow')
  held = null
  await two.auth.login('bob', 'password')
  line.forEach((ask) => ask.go())
  await settle()
  assert.deepEqual([two.me(), two.id()], ['bob', 'id-bob'])
})

test('signing out reaches the other tabs of this browser: while it opens', async () => {
  const early = JSON.stringify(ANN)
  kept.set(KEY, `0 ${Date.now()}.x`)
  window.__bootMe = Promise.resolve(new Response(early, { status: 200, headers: { 'content-type': 'application/json' } }))
  const two = await open(NOBODY)
  assert.deepEqual(two.names, [null])
})

test('signing out works when the browser keeps nothing', async () => {
  const one = await open(ANN)
  broken = true
  await one.auth.logout()
  assert.equal(one.me(), null)
})

test('the mark has no name in it', async () => {
  const one = await open(ANN)
  await one.auth.logout()
  await one.auth.login('bob', 'password')
  assert.match(kept.get(KEY) ?? '', /^\d+\.[a-z0-9]+ \d+\.[a-z0-9]+$/)
})
