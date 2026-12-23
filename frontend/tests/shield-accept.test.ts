import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    const found = next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0]
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found
  },
  load(url, context, next) {
    if (/\/ChatEmbeds\.tsx/.test(url)) return { format: 'module', source: 'export const embedOf = () => null', shortCircuit: true }
    return next(url, context)
  }
})
await import('./alias.ts')

const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')

const kept = new Map<string, string>()
type Disk = Map<string, Map<string, unknown>>
let disk: Disk = new Map()
const answer = <T>(result: T, tx?: { oncomplete?: (() => void) | null }) => {
  const request = { result, onsuccess: null as (() => void) | null, onerror: null }
  setImmediate(() => {
    request.onsuccess?.()
    setImmediate(() => tx?.oncomplete?.())
  })
  return request
}
const databaseOn = (disk: Disk) => ({
  version: 1,
  get objectStoreNames() {
    return Object.assign([...disk.keys()], { contains: (name: string) => disk.has(name) })
  },
  createObjectStore: (name: string) => void disk.set(name, new Map()),
  close: () => undefined,
  transaction: () => {
    const tx = { oncomplete: null as (() => void) | null, objectStore: (name: string) => {
      const rows = disk.get(name)!
      return {
        get: (key: string) => answer(rows.get(key), tx),
        put: (value: unknown, key: string) => answer(void rows.set(key, value), tx),
        delete: (key: string) => answer(void rows.delete(key), tx),
        clear: () => answer(rows.clear(), tx),
        getAll: ({ lo, hi }: { lo: string; hi: string }) => answer([...rows].filter(([key]) => key >= lo && key <= hi).sort().map(([, row]) => row), tx)
      }
    } }
    return tx
  }
})
class Socket {
  readyState = 0
  send() {}
  close() {}
}
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(new EventTarget(), { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
  }),
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key)
  },
  WebSocket: Socket,
  IDBKeyRange: { bound: (lo: string, hi: string) => ({ lo, hi }) },
  indexedDB: {
    databases: async () => [{ name: 'shield' }],
    open: () => {
      const request = { result: databaseOn(disk), onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null }
      setImmediate(() => {
        request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    }
  }
})

const person = (name: string, id: string) => {
  const phrase = newPhrase()
  return { name, id, phrase, wire: toWire(publicOf(derive(phrase, id), id, 1)) }
}
const ANN = person('ann', '11111111-1111-4111-8111-111111111111')
const BEN = person('ben', '22222222-2222-4222-8222-222222222222')
const CAT = person('cat', '33333333-3333-4333-8333-333333333333')
const OLD_BEN = person('ben', BEN.id)

type Wire = typeof BEN.wire
let cookie = ANN
let bensKey: Wire | null = null
let on = false
let asked = false
let refusesEvery = false
let failing: ((path: string) => boolean) | null = null
let hold: ((path: string) => Promise<unknown> | null) | null = null
let calls: string[] = []

const did = (what: string) => calls.filter((call) => call === what).length
const ACCEPT = 'PUT /api/dm/ben/shield'
const BENS_KEY = 'GET /api/shield/keys/ben'

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://localhost').pathname
  const method = init.method ?? 'GET'
  const who = cookie
  calls.push(`${method} ${path}`)
  await hold?.(path)
  if (failing?.(path)) return Response.json({ error: 'try later' }, { status: 503 })
  if (path === '/api/me' || path === '/api/login') return Response.json({ id: who.id, name: who.name })
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link: false, optin: true }, allowed: true, moderation_keys: [], rp_id: 'localhost' })
  if (path === '/api/shield/me') return Response.json({ key: who.wire, history: [], logins: 1 })
  if (path === '/api/shield/keys/ben') return bensKey ? Response.json(bensKey) : Response.json({ error: 'no private messaging yet' }, { status: 404 })
  if (path === '/api/dms') return Response.json([{ id: BEN.id, name: 'ben', avatar: null, verified: true, bio: '', presence: 'online', unread: 0 }])
  if (path === '/api/dm/ben/shield' && method === 'PUT') {
    if (!bensKey || refusesEvery) return Response.json({ error: "they haven't set up private messaging", nudge: true }, { status: 409 })
    if (!asked) return Response.json({ error: 'ask first', code: 'ask_first' }, { status: 409 })
    on = true
    asked = false
    return Response.json({ on, by: who.name, at: 2, id: 1 })
  }
  if (path === '/api/dm/ben')
    return Response.json({ name: 'ben', friends: true, lines: [], shield: { on, by: null, at: null, optin: true, pending: asked ? { by: 'ben', at: 1 } : null }, keys: { me: who.wire.kid, them: bensKey } })
  return Response.json({})
}) as typeof fetch

const settle = async (rounds = 60) => {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setImmediate(done))
}
const until = async (what: () => boolean, why: string) => {
  for (let i = 0; i < 600; i++) {
    if (what()) return
    await new Promise((done) => setTimeout(done, 1))
  }
  assert.fail(why)
}

let count = 0
async function open() {
  const tab = `?tab=t${count++}`
  const src = <T>(file: string) => import(new URL(`../src/infra/${file}${tab}`, import.meta.url).href) as Promise<T>
  const { store } = await src<typeof import('../src/infra/store.ts')>('store.ts')
  const auth = await src<typeof import('../src/infra/atoms/auth-atoms.ts')>('atoms/auth-atoms.ts')
  const state = await src<typeof import('../src/infra/atoms/shield-state.ts')>('atoms/shield-state.ts')
  const dms = await src<typeof import('../src/infra/atoms/dm-atoms.ts')>('atoms/dm-atoms.ts')
  const shield = await src<typeof import('../src/infra/atoms/shield-atoms.ts')>('atoms/shield-atoms.ts')
  const profile = await src<typeof import('../src/infra/atoms/profile-atoms.ts')>('atoms/profile-atoms.ts')
  profile.followLogin()
  store.sub(auth.meAtom, dms.closeAllDms)
  await auth.loadMe()
  await until(() => store.get(state.shieldStateAtom) === 'locked', 'the shield never loaded')
  assert.equal(await shield.unlockShield(ANN.phrase), 'ok')
  await dms.loadDms()
  dms.selectDm('ben')
  await until(() => !!store.get(dms.dmThreadsAtom).ben?.loaded, 'the chat never loaded')
  await settle()
  const thread = () => store.get(dms.dmThreadsAtom).ben
  return { auth, dms, shield, store, thread, words: () => store.get(dms.dmNoticeAtom)?.words, prompt: () => store.get(dms.dmPromptAtom).ben }
}

async function askedAfterOpening(key: Wire = BEN.wire) {
  const tab = await open()
  assert.equal(tab.thread()?.keys?.them, null)
  bensKey = key
  asked = true
  tab.dms.patchShield('ben', { pending: { by: 'ben', at: 1 } })
  calls = []
  return tab
}

beforeEach(async () => {
  await settle()
  kept.clear()
  disk = new Map()
  cookie = ANN
  bensKey = null
  on = false
  asked = false
  refusesEvery = false
  failing = null
  hold = null
  calls = []
})

after(() => setTimeout(() => process.exit(), 50).unref())

test('the first accept turns private chat on when their key came after the chat was opened', async () => {
  const tab = await askedAfterOpening()
  assert.equal(await tab.dms.acceptShield('ben'), true)
  assert.equal(did(ACCEPT), 1)
  assert.equal(on, true)
  assert.equal(tab.thread()?.shield?.on, true)
  assert.equal(tab.thread()?.shield?.pending, null)
  assert.equal(tab.thread()?.keys?.them?.kid, BEN.wire.kid)
  assert.ok(disk.get('peers')?.has(BEN.id), 'their key was checked against this device first')
  assert.deepEqual([tab.words(), tab.prompt()], [undefined, undefined])
})

test('an accept with their key already here asks for nothing more', async () => {
  bensKey = BEN.wire
  asked = true
  const tab = await open()
  calls = []
  assert.equal(await tab.dms.acceptShield('ben'), true)
  assert.deepEqual([did(ACCEPT), did(BENS_KEY)], [1, 0])
})

test('an accept for someone without a key says so and sends nothing', async () => {
  const tab = await askedAfterOpening()
  bensKey = null
  assert.equal(await tab.dms.acceptShield('ben'), false)
  assert.deepEqual([did(ACCEPT), did(BENS_KEY), tab.prompt()], [0, 1, 'nudge'])
})

test('an accept the server keeps refusing is tried twice, never more', async () => {
  bensKey = BEN.wire
  asked = true
  const tab = await open()
  refusesEvery = true
  calls = []
  assert.equal(await tab.dms.acceptShield('ben'), false)
  await settle()
  assert.deepEqual([did(ACCEPT), did(BENS_KEY), tab.prompt()], [2, 1, 'nudge'])
  assert.equal(on, false)
})

test('an accept that cannot load their key says why, and the next one works', async () => {
  const tab = await askedAfterOpening()
  failing = (path) => path === '/api/shield/keys/ben'
  assert.equal(await tab.dms.acceptShield('ben'), false)
  assert.deepEqual([did(ACCEPT), tab.words(), tab.prompt()], [0, 'try later', undefined])
  failing = null
  await until(() => !!tab.thread()?.keys?.them, 'the chat was not loaded again')
  assert.equal(await tab.dms.acceptShield('ben'), true)
})

test('an accept never goes on by itself with a key that changed', async () => {
  const tab = await askedAfterOpening()
  disk.get('peers')!.set(BEN.id, { kid: OLD_BEN.wire.kid, ed: OLD_BEN.wire.ed25519, x: OLD_BEN.wire.x25519, first_seen: 1, verified_kid: null })
  assert.equal(await tab.dms.acceptShield('ben'), false)
  assert.deepEqual([did(ACCEPT), on, tab.thread()?.keysChanged], [0, false, true])
  assert.equal(tab.words(), 'keys changed. check the safety code')
  assert.equal(await tab.dms.acceptShield('ben'), true)
})

test('an accept never goes on with a key that is not signed by them', async () => {
  const tab = await askedAfterOpening({ ...BEN.wire, x25519: OLD_BEN.wire.x25519 })
  assert.equal(await tab.dms.acceptShield('ben'), false)
  assert.deepEqual([did(ACCEPT), on, tab.prompt()], [0, false, 'nudge'])
})

test('an accept never goes on with a key this device could not check', async () => {
  const tab = await askedAfterOpening()
  const peers = disk.get('peers')!
  disk.delete('peers')
  assert.equal(await tab.dms.acceptShield('ben'), false)
  assert.deepEqual([did(ACCEPT), on], [0, false])
  assert.ok(tab.words())
  disk.set('peers', peers)
})

const waiting = async () => {
  const tab = await askedAfterOpening()
  const gates: (() => void)[] = []
  hold = (path) => (path === '/api/shield/keys/ben' ? new Promise<void>((done) => gates.push(done)) : null)
  const done = tab.dms.acceptShield('ben')
  await until(() => gates.length === 1, 'never asked for their key')
  hold = null
  return { tab, done, go: () => gates.forEach((open) => open()) }
}

test('locking while their key loads sends nothing', async () => {
  const { tab, done, go } = await waiting()
  await tab.shield.lockShield()
  go()
  assert.equal(await done, false)
  assert.deepEqual([did(ACCEPT), on, tab.prompt()], [0, false, 'unlock'])
})

test('signing out while their key loads sends nothing', async () => {
  const { tab, done, go } = await waiting()
  await tab.auth.logout()
  go()
  assert.equal(await done, false)
  await settle()
  assert.deepEqual([did(ACCEPT), on, tab.thread(), tab.words(), tab.prompt()], [0, false, undefined, undefined, undefined])
})

for (const [name, breaks] of [
  ['answers', false],
  ['fails', true]
] as const)
  test(`another account never gets an accept from this one: their key ${name} after the switch`, async () => {
    const { tab, done, go } = await waiting()
    await tab.auth.logout()
    cookie = CAT
    await tab.auth.login('cat', 'password')
    await until(() => tab.store.get(tab.auth.myIdAtom) === CAT.id, 'cat never came in')
    assert.equal(await tab.shield.unlockShield(CAT.phrase), 'ok')
    bensKey = null
    await tab.dms.loadDms()
    tab.dms.selectDm('ben')
    await until(() => !!tab.thread()?.loaded, 'the chat never loaded')
    await settle()
    const was = tab.thread()
    calls = []
    bensKey = BEN.wire
    if (breaks) failing = (path) => path === '/api/shield/keys/ben'
    go()
    assert.equal(await done, false)
    await settle()
    assert.deepEqual([did(ACCEPT), on, tab.words(), tab.prompt()], [0, false, undefined, undefined])
    assert.deepEqual(tab.thread(), was)
    assert.deepEqual(calls, [])
  })
