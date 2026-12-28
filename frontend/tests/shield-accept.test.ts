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
let holdPeer: Promise<void> | null = null
let peersFull = false
let peersUnread = false
const refusedPut = (tx: { onerror?: (() => void) | null; error?: unknown }) => {
  tx.error = new Error('full')
  setImmediate(() => tx.onerror?.())
  return {}
}
const refusedGet = (tx: { onerror?: (() => void) | null; error?: unknown }) => {
  tx.error = new Error('unread')
  setImmediate(() => tx.onerror?.())
  return {}
}
const answer = <T>(result: T | (() => T), tx?: { oncomplete?: (() => void) | null }, wait: Promise<void> | null = null) => {
  const request = { result: undefined as T | undefined, onsuccess: null as (() => void) | null, onerror: null }
  setImmediate(async () => {
    if (wait) await wait
    request.result = result instanceof Function ? result() : result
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
    const tx = { oncomplete: null as (() => void) | null, onerror: null as (() => void) | null, objectStore: (name: string) => {
      const rows = disk.get(name)
      if (!rows) throw new Error('no such store')
      return {
        get: (key: string) => (name === 'peers' && peersUnread ? refusedGet(tx) : answer(() => rows.get(key), tx, name === 'peers' ? holdPeer : null)),
        put: (value: unknown, key: string) => (name === 'peers' && peersFull ? refusedPut(tx) : answer(void rows.set(key, value), tx)),
        delete: (key: string) => answer(void rows.delete(key), tx),
        clear: () => answer(rows.clear(), tx),
        getAll: ({ lo, hi }: { lo: string; hi: string }) => answer([...rows].filter(([key]) => key >= lo && key <= hi).sort().map(([, row]) => row), tx)
      }
    } }
    return tx
  }
})
type Frame = Record<string, unknown>
const sockets: Socket[] = []
class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  constructor() {
    sockets.push(this)
    setImmediate(() => {
      this.readyState = 1
      this.onopen?.()
    })
  }
  hear(frame: Frame) {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type === 'auth') this.hear({ type: 'authed', ok: true, name: cookie.name })
  }
  close() {
    this.readyState = 3
  }
}
const { WATCHDOG_MS } = await import('../src/infra/rt/wire.ts')
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = ((run: () => void, ms?: number) => realTimeout(ms === WATCHDOG_MS ? () => undefined : run, ms)) as typeof setTimeout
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
const DAN = '44444444-4444-4444-8444-444444444444'
const OLD_BEN = person('ben', BEN.id)

type Wire = typeof BEN.wire
let cookie = ANN
let bensKey: Wire | null = null
let on = false
let asked = false
let refusesEvery = false
let failing: ((path: string) => boolean) | null = null
let hold: ((path: string, method: string) => Promise<unknown> | null) | null = null
let answers: ((path: string) => Response | null) | null = null
let calls: string[] = []
let sentFor: string[] = []
let onScreen: unknown[] = []
let drawnTo: unknown[] = []
let lines: Record<string, unknown[]> = {}
let media = false

const did = (what: string) => calls.filter((call) => call === what).length
const ACCEPT = 'PUT /api/dm/ben/shield'
const BENS_KEY = 'GET /api/shield/keys/ben'

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://localhost').pathname
  const method = init.method ?? 'GET'
  const who = cookie
  calls.push(`${method} ${path}`)
  await hold?.(path, method)
  if (failing?.(path)) return Response.json({ error: 'try later' }, { status: 503 })
  const said = answers?.(path)
  if (said) return said
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me' || path === '/api/login') return Response.json({ id: who.id, name: who.name })
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media, groups: false, unfurl: false, passkeys: false, link: false, optin: true }, allowed: true, moderation_keys: [], rp_id: 'localhost' })
  if (path === '/api/shield/me') return Response.json({ key: who.wire, history: [], logins: 1 })
  if (path === '/api/shield/keys/ben') return bensKey ? Response.json(bensKey) : Response.json({ error: 'no private messaging yet' }, { status: 404 })
  if (path === '/api/dms') return Response.json([{ id: BEN.id, name: 'ben', avatar: null, verified: true, bio: '', presence: 'online', unread: 0 }, { id: DAN, name: 'dan', avatar: null, verified: true, bio: '', presence: 'online', unread: 0 }])
  if (path === '/api/dm/dan') return Response.json({ name: 'dan', friends: true, lines: [] })
  if (path === '/api/dm/ben/shield' && method === 'PUT') {
    onScreen.push((JSON.parse(String(init.body)) as Frame).viewing)
    drawnTo.push((JSON.parse(String(init.body)) as Frame).seen)
    if (!bensKey || refusesEvery) return Response.json({ error: "they haven't set up private messaging", nudge: true }, { status: 409 })
    if (!asked) return Response.json({ error: 'ask first', code: 'ask_first' }, { status: 409 })
    on = true
    asked = false
    return Response.json({ on, by: who.name, at: 2, id: 1 })
  }
  if (path === '/api/dm/ben' && method === 'POST') {
    const { sealed, text, viewing, seen } = JSON.parse(String(init.body)) as { sealed?: { keys: { kid: string }[] }; text?: string; viewing?: boolean; seen?: number }
    onScreen.push(viewing)
    drawnTo.push(seen)
    sentFor.push(sealed?.keys.find(({ kid }) => kid !== who.wire.kid)?.kid ?? `plain: ${text}`)
    return Response.json({ id: 50 + sentFor.length, from: who.name, to: 'ben', text: '', at: Date.now(), images: [], reply: null, sealed }, { status: 201 })
  }
  if (path === '/api/dm/ben')
    return Response.json({ name: 'ben', friends: true, lines: lines[who.name] ?? [], shield: { on, by: null, at: null, optin: true, pending: asked ? { by: 'ben', at: 1 } : null }, keys: { me: who.wire.kid, them: bensKey } })
  return Response.json({})
}) as typeof fetch

const settle = async (rounds = 60) => {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setImmediate(done))
}
const until = async (what: () => boolean, why: string) => {
  for (let i = 0; i < 5000; i++) {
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
  await until(() => ['locked', 'ready'].includes(store.get(state.shieldStateAtom)), 'the shield never loaded')
  if (store.get(state.shieldStateAtom) === 'locked') assert.equal(await shield.unlockShield(ANN.phrase), 'ok')
  await dms.loadDms()
  dms.selectDm('ben')
  await until(() => !!store.get(dms.dmThreadsAtom).ben?.loaded, 'the chat never loaded')
  await settle()
  const thread = () => store.get(dms.dmThreadsAtom).ben
  const listen = async () => {
    const { startEvents } = await src<typeof import('../src/infra/events.ts')>('events.ts')
    const { rtPhaseAtom } = await src<typeof import('../src/infra/rt/client.ts')>('rt/client.ts')
    startEvents()
    await until(() => store.get(rtPhaseAtom) === 'open', 'the socket never opened')
    await settle()
  }
  return { src, state, listen, auth, dms, shield, store, thread, words: () => store.get(dms.dmNoticeAtom)?.words, prompt: () => store.get(dms.dmPromptAtom).ben }
}

async function askedAfterOpening(key: Wire = BEN.wire, connected = false) {
  const tab = await open()
  if (connected) await tab.listen()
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
  holdPeer = null
  peersFull = false
  peersUnread = false
  answers = null
  calls = []
  sentFor = []
  onScreen = []
  drawnTo = []
  lines = {}
  media = false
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

async function catComesIn(tab: Awaited<ReturnType<typeof open>>, key: Wire | null) {
  await tab.auth.logout()
  cookie = CAT
  await tab.auth.login('cat', 'password')
  await until(() => tab.store.get(tab.auth.myIdAtom) === CAT.id, 'cat never came in')
  await until(() => tab.store.get(tab.state.shieldStateAtom) === 'locked', 'the shield never loaded for cat')
  assert.equal(await tab.shield.unlockShield(CAT.phrase), 'ok')
  bensKey = key
  await tab.dms.loadDms()
  tab.dms.selectDm('ben')
  await until(() => !!tab.thread()?.loaded, 'the chat never loaded')
  await settle()
}

for (const [name, breaks] of [
  ['answers', false],
  ['fails', true]
] as const)
  test(`another account never gets an accept from this one: their key ${name} after the switch`, async () => {
    const { tab, done, go } = await waiting()
    await catComesIn(tab, null)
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

const SHIELD = '/api/dm/ben/shield'
const CHECK_CODE = 'keys changed. check the safety code'
const pinned = (key: Wire) => ({ kid: key.kid, ed: key.ed25519, x: key.x25519, first_seen: 1, verified_kid: null })
const gate = () => {
  let open = () => undefined as void
  const wait = new Promise<void>((done) => (open = done))
  return { wait, open }
}

async function movedWhileWaiting(before: (tab: Awaited<ReturnType<typeof open>>) => void = () => undefined) {
  const tab = await askedAfterOpening(BEN.wire, true)
  disk.get('peers')!.set(BEN.id, pinned(OLD_BEN.wire))
  before(tab)
  const gates: (() => void)[] = []
  hold = (path) => (path === '/api/shield/keys/ben' ? new Promise<void>((done) => gates.push(done)) : null)
  const done = tab.dms.acceptShield('ben')
  await until(() => gates.length === 1, 'never asked for their key')
  sockets.at(-1)!.hear({ type: 'shield_keys', name: 'ben', user_id: BEN.id, kid: BEN.wire.kid })
  await until(() => gates.length === 2, 'the event never asked for their key')
  hold = null
  return { tab, done, accept: gates[0]!, event: gates[1]! }
}

test('an accept stops when another check saw the key change first', async () => {
  const { tab, done, accept, event } = await movedWhileWaiting()
  event()
  await until(() => !!tab.thread()?.keysChanged, 'the event never warned')
  accept()
  assert.equal(await done, false)
  assert.deepEqual([did(ACCEPT), on, tab.thread()?.keysChanged, tab.words()], [0, false, true, CHECK_CODE])
  assert.equal(await tab.dms.acceptShield('ben'), true)
})

test('an accept stops when another check has pinned the new key and not warned yet', async () => {
  const { tab, done, accept, event } = await movedWhileWaiting()
  const peers = disk.get('peers')!
  const put = peers.set.bind(peers)
  let warned: boolean | undefined
  peers.set = (key, value) => {
    warned = !!tab.thread()?.keysChanged
    accept()
    return put(key, value)
  }
  event()
  assert.equal(await done, false)
  assert.equal(warned, false)
  assert.deepEqual([did(ACCEPT), on, tab.thread()?.keysChanged, tab.words()], [0, false, true, CHECK_CODE])
})

test('an accept stops for a new change while an older warning is still up', async () => {
  const { tab, done, accept, event } = await movedWhileWaiting((tab) => tab.dms.patchThread('ben', { keysChanged: true }))
  event()
  await until(() => (disk.get('peers')!.get(BEN.id) as { kid: string }).kid === BEN.wire.kid, 'the event never pinned the key')
  await settle()
  accept()
  assert.equal(await done, false)
  assert.deepEqual([did(ACCEPT), tab.words()], [0, CHECK_CODE])
})

test('an accept goes on past a warning that was up before the press', async () => {
  const tab = await askedAfterOpening()
  disk.get('peers')!.set(BEN.id, pinned(BEN.wire))
  tab.dms.patchThread('ben', { keysChanged: true })
  assert.equal(await tab.dms.acceptShield('ben'), true)
  assert.equal(did(ACCEPT), 1)
})

const refusals: [string, () => Response | null][] = [
  ['yes', () => null],
  ['no key', () => Response.json({ error: "they haven't set up private messaging", nudge: true }, { status: 409 })],
  ['keys changed', () => Response.json({ error: 'keys changed', keys: { me: ANN.wire, them: OLD_BEN.wire } }, { status: 409 })],
  ['a refusal', () => Response.json({ error: 'try later' }, { status: 503 })]
]
for (const [name, says] of refusals)
  test(`another account never gets the answer to a turn on from this one: ${name}`, async () => {
    bensKey = BEN.wire
    asked = true
    const tab = await open()
    const { wait, open: go } = gate()
    hold = (path) => (path === SHIELD ? wait : null)
    calls = []
    const done = tab.dms.toggleShield('ben', true)
    await until(() => did(ACCEPT) === 1, 'never sent')
    hold = null
    await catComesIn(tab, BEN.wire)
    const was = tab.thread()
    const pins = new Map(disk.get('peers'))
    answers = (path) => (path === SHIELD ? says() : null)
    go()
    assert.equal(await done, 'failed')
    await settle()
    assert.deepEqual([tab.thread(), tab.words(), tab.prompt()], [was, undefined, undefined])
    assert.deepEqual(disk.get('peers'), pins)
  })

test('another account never gets a changed key still being checked for this one', async () => {
  bensKey = BEN.wire
  asked = true
  const tab = await open()
  const { wait, open: go } = gate()
  answers = (path) => {
    if (path !== SHIELD) return null
    holdPeer = wait
    return Response.json({ error: 'keys changed', keys: { me: ANN.wire, them: OLD_BEN.wire } }, { status: 409 })
  }
  const done = tab.dms.toggleShield('ben', true)
  await until(() => tab.thread()?.keys?.them?.kid === OLD_BEN.wire.kid, 'the keys never came')
  await settle()
  holdPeer = null
  answers = null
  await catComesIn(tab, BEN.wire)
  const was = tab.thread()
  go()
  assert.equal(await done, 'failed')
  await settle()
  assert.deepEqual([tab.thread(), tab.words(), tab.prompt()], [was, undefined, undefined])
})

test('a changed key found after moving to another chat warns only in its own chat', async () => {
  const { tab, done, go } = await waiting()
  disk.get('peers')!.set(BEN.id, pinned(OLD_BEN.wire))
  tab.dms.selectDm('dan')
  go()
  assert.equal(await done, false)
  assert.deepEqual([did(ACCEPT), tab.words(), tab.thread()?.keysChanged], [0, undefined, true])
})

for (const [name, path] of [
  ['their key', '/api/shield/keys/ben'],
  ['the second try', SHIELD]
] as const)
  test(`an accept that fails on ${name} after moving to another chat says nothing there`, async () => {
    const { tab, done, go } = await waiting()
    failing = (asks) => asks === path
    tab.dms.selectDm('dan')
    go()
    assert.equal(await done, false)
    assert.equal(tab.words(), undefined)
  })

test('words from an accept leave with their chat', async () => {
  const { tab, done, go } = await waiting()
  disk.get('peers')!.set(BEN.id, pinned(OLD_BEN.wire))
  go()
  assert.equal(await done, false)
  assert.equal(tab.words(), CHECK_CODE)
  tab.dms.selectDm('dan')
  assert.equal(tab.words(), undefined)
})

test('a turn off that fails still says why', async () => {
  bensKey = BEN.wire
  on = true
  const tab = await open()
  failing = (path) => path === SHIELD
  assert.equal(await tab.dms.toggleShield('ben', false), 'failed')
  assert.equal(tab.words(), 'try later')
})

const TAP_AGAIN = 'keys changed. tap send again'
const TOO_LONG = 'that took too long. try again'
const pinIs = (key: Wire) => (disk.get('peers')!.get(BEN.id) as { kid: string }).kid === key.kid

async function shielded() {
  bensKey = OLD_BEN.wire
  on = true
  const tab = await open()
  await tab.listen()
  return { ...tab, socket: sockets.at(-1)!, send: () => tab.dms.sendDm('ben', 'hello') }
}
type Tab = Awaited<ReturnType<typeof shielded>>

async function newKey(...tabs: Tab[]) {
  bensKey = BEN.wire
  for (const tab of tabs) tab.socket.hear({ type: 'shield_keys', name: 'ben', user_id: BEN.id, kid: BEN.wire.kid })
  await until(() => tabs.every((tab) => tab.thread()?.keys?.them?.kid === BEN.wire.kid), 'the new key never came')
}

const slowCheck = () => {
  const { wait, open: go } = gate()
  holdPeer = wait
  return () => {
    holdPeer = null
    go()
  }
}

async function waitsOut<T>(work: (tooLate: () => Promise<void>) => Promise<T>): Promise<T> {
  const real = globalThis.setTimeout
  const waits: (() => void)[] = []
  globalThis.setTimeout = ((run: () => void, ms?: number) => (ms === 10_000 ? void waits.push(run) : real(run, ms))) as typeof setTimeout
  try {
    return await work(async () => {
      await settle()
      for (const run of waits.splice(0)) run()
    })
  } finally {
    globalThis.setTimeout = real
  }
}

const timedOut = <T>(send: () => Promise<T>) =>
  waitsOut(async (tooLate) => {
    const sending = send()
    await tooLate()
    return sending
  })

test('a message with a key that did not change goes out at once', async () => {
  const tab = await shielded()
  assert.equal(await tab.send(), null)
  assert.deepEqual([sentFor, tab.words(), tab.thread()?.keysChanged], [[OLD_BEN.wire.kid], undefined, undefined])
})

for (const slow of [false, true])
  test(`a message waits for the check of a new key before sending${slow ? ', also a slow one' : ''}`, async () => {
    const tab = await shielded()
    const go = slowCheck()
    await newKey(tab)
    const sending = tab.send()
    if (slow) {
      await settle(200)
      assert.deepEqual([sentFor, tab.words()], [[], undefined])
    }
    go()
    assert.equal(await sending, TAP_AGAIN)
    assert.deepEqual([sentFor, tab.words(), tab.thread()?.keysChanged], [[], TAP_AGAIN, true])
    assert.equal(await tab.send(), null)
    assert.deepEqual(sentFor, [BEN.wire.kid])
  })

for (const slow of [false, true])
  test(`a message pressed while its chat loads waits for the check of a new key${slow ? ', also a slow one' : ''}`, async () => {
    const tab = await shielded()
    tab.store.set(tab.dms.dmThreadsAtom, {})
    bensKey = BEN.wire
    const go = slow ? slowCheck() : () => undefined
    const loading = tab.dms.loadThread('ben')
    const sending = tab.send()
    await settle(200)
    if (slow) assert.deepEqual([sentFor, tab.words()], [[], undefined])
    go()
    assert.equal(await sending, TAP_AGAIN)
    await loading
    assert.deepEqual([sentFor, tab.thread()?.keysChanged], [[], true])
    assert.equal(await tab.send(), null)
    assert.deepEqual(sentFor, [BEN.wire.kid])
  })

test('a message pressed before the words about a new key came up waits for another press', async () => {
  const tab = await shielded()
  const { nextTurn } = await tab.src<typeof import('../src/infra/failed-lines.ts')>('failed-lines.ts')
  const press = nextTurn()
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  assert.equal(await tab.dms.sendDm('ben', 'hello', [], null, null, null, null, undefined, undefined, press), TAP_AGAIN)
  assert.deepEqual(sentFor, [])
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [BEN.wire.kid])
})

test('a message pressed with the words about a new key up goes out', async () => {
  const tab = await shielded()
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [BEN.wire.kid])
})

test('a second new key is checked too, with the words about the first still up', async () => {
  const tab = await shielded()
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  const go = slowCheck()
  const next = person('ben', BEN.id).wire
  bensKey = next
  tab.socket.hear({ type: 'shield_keys', name: 'ben', user_id: BEN.id, kid: next.kid })
  await until(() => tab.thread()?.keys?.them?.kid === next.kid, 'the second key never came')
  const sending = tab.send()
  await settle()
  go()
  assert.equal(await sending, TAP_AGAIN)
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [next.kid])
})

test('a new key the server names is told once, and the next press goes out', async () => {
  const tab = await shielded()
  answers = (path) => (path === '/api/dm/ben' ? Response.json({ error: 'keys changed', keys: { me: ANN.wire, them: BEN.wire } }, { status: 409 }) : null)
  assert.equal(await tab.send(), TAP_AGAIN)
  answers = null
  assert.equal(tab.thread()?.keysChanged, true)
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [BEN.wire.kid])
})

test('a check that never ends sends nothing, says so, and is asked again', async () => {
  const tab = await shielded()
  const go = slowCheck()
  await newKey(tab)
  assert.equal(await timedOut(tab.send), TOO_LONG)
  assert.deepEqual([sentFor, tab.words(), did('POST /api/dm/ben')], [[], TOO_LONG, 0])
  assert.equal(await timedOut(tab.send), TOO_LONG)
  go()
  await until(() => pinIs(BEN.wire), 'the check never ended')
  await settle()
  tab.dms.seenKeysChanged('ben')
  await settle()
  assert.deepEqual([sentFor, did('POST /api/dm/ben')], [[], 0])
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [BEN.wire.kid])
})

test('a check that breaks sends nothing until it works again', async () => {
  const tab = await shielded()
  const peers = disk.get('peers')!
  disk.delete('peers')
  await newKey(tab)
  assert.ok(await tab.send())
  assert.ok(tab.words())
  assert.deepEqual([sentFor, did('POST /api/dm/ben')], [[], 0])
  disk.set('peers', peers)
  assert.equal(await tab.send(), TAP_AGAIN)
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [BEN.wire.kid])
})

test('a new key one tab checked first still stops the first press in the other', async () => {
  const one = await shielded()
  const two = await shielded()
  await newKey(one)
  await until(() => !!one.thread()?.keysChanged, 'the words never came')
  await newKey(two)
  await settle()
  assert.equal(await two.send(), TAP_AGAIN)
  assert.deepEqual([sentFor, two.words(), two.thread()?.keysChanged], [[], TAP_AGAIN, true])
  assert.equal(await two.send(), null)
  assert.equal(await one.send(), null)
  assert.deepEqual(sentFor, [BEN.wire.kid, BEN.wire.kid])
})

test('a new key both tabs check at once stops the first press in each', async () => {
  const one = await shielded()
  const two = await shielded()
  const go = slowCheck()
  await newKey(one, two)
  const sending = [one.send(), two.send()]
  await settle()
  go()
  assert.deepEqual(await Promise.all(sending), [TAP_AGAIN, TAP_AGAIN])
  assert.deepEqual(sentFor, [])
})

test('a tab opened after another one checked a new key says it once', async () => {
  const one = await shielded()
  await newKey(one)
  await until(() => !!one.thread()?.keysChanged, 'the words never came')
  const two = await open()
  assert.equal(two.thread()?.keysChanged, undefined)
  assert.equal(await two.dms.sendDm('ben', 'hello'), TAP_AGAIN)
  await settle()
  const three = await open()
  assert.equal(await three.dms.sendDm('ben', 'hello'), null)
  assert.deepEqual(sentFor, [BEN.wire.kid])
})

for (const [what, close] of [
  ['ok', (tab: Tab) => tab.dms.seenKeysChanged('ben')],
  ['a matching safety code', (tab: Tab) => void tab.dms.verifyPeer('ben', true, BEN.wire)]
] as const)
  test(`a new key answered with ${what} is told in every tab`, async () => {
    const one = await shielded()
    await newKey(one)
    await until(() => !!one.thread()?.keysChanged, 'the words never came')
    close(one)
    await settle()
    assert.equal(one.thread()?.keysChanged, false)
    const two = await open()
    assert.equal(two.thread()?.verified, what !== 'ok')
    assert.equal(await two.dms.sendDm('ben', 'hello'), null)
    assert.equal(await one.send(), null)
    assert.deepEqual(sentFor, [BEN.wire.kid, BEN.wire.kid])
  })

for (const slow of [false, true])
  test(`turning private chat on waits for the check of a new key${slow ? ', also a slow one' : ''}`, async () => {
    const tab = await shielded()
    on = false
    asked = true
    const go = slowCheck()
    await newKey(tab)
    const turning = tab.dms.toggleShield('ben', true)
    if (slow) {
      await settle(200)
      assert.equal(did(ACCEPT), 0)
    }
    go()
    assert.equal(await turning, 'failed')
    assert.deepEqual([did(ACCEPT), on, tab.words(), tab.thread()?.keysChanged], [0, false, 'keys changed. try again', true])
    assert.equal(await tab.dms.toggleShield('ben', true), 'ok')
    assert.equal(did(ACCEPT), 1)
  })

async function hears(tab: Tab, key: Wire | null) {
  if (key) bensKey = key
  tab.socket.hear({ type: 'shield_keys', name: 'ben', user_id: BEN.id, kid: key?.kid ?? null })
  await until(() => tab.thread()?.keys?.them?.kid === key?.kid, 'the key never came')
}

const acts: [string, (tab: Tab) => Promise<unknown>, unknown, unknown][] = [
  ['a message', (tab) => tab.send(), TAP_AGAIN, null],
  ['turning private chat on', (tab) => tab.dms.toggleShield('ben', true), 'failed', 'ok']
]
const replies: [string, (tab: Tab) => unknown, boolean?][] = [
  ['ok', (tab) => tab.dms.seenKeysChanged('ben')],
  ['a matching safety code', (tab) => tab.dms.verifyPeer('ben', true, tab.thread()!.keys!.them!), true],
  ['nothing', () => undefined]
]
for (const [what, act, first, second] of acts) {
  for (const [said, reply, told] of replies)
    test(`checks that end in another order: ${what}, after ${said}`, async () => {
      const tab = await shielded()
      asked = true
      const go = slowCheck()
      await hears(tab, BEN.wire)
      await settle()
      holdPeer = null
      await hears(tab, OLD_BEN.wire)
      await settle()
      go()
      await until(() => pinIs(BEN.wire), 'the check never ended')
      await settle()
      await reply(tab)
      await hears(tab, BEN.wire)
      await settle()
      if (!told) assert.equal(await act(tab), first)
      assert.deepEqual([sentFor, did(ACCEPT), tab.thread()?.keysChanged, !!tab.thread()?.verified], [[], 0, true, false])
      assert.equal(await act(tab), second)
      assert.deepEqual([sentFor.filter((kid) => kid !== BEN.wire.kid), sentFor.length + did(ACCEPT)], [[], 1])
    })

  test(`a check that ends with no key on show: ${what}`, async () => {
    const tab = await shielded()
    asked = true
    const go = slowCheck()
    await hears(tab, BEN.wire)
    await settle()
    await hears(tab, null)
    go()
    holdPeer = null
    await until(() => pinIs(BEN.wire), 'the check never ended')
    await settle()
    await hears(tab, BEN.wire)
    await settle()
    assert.equal(await act(tab), first)
    assert.deepEqual([sentFor, did(ACCEPT), tab.thread()?.keysChanged], [[], 0, true])
    assert.equal(await act(tab), second)
  })
}

const pin = () => disk.get('peers')!.get(BEN.id) as { kid: string; verified_kid: string | null }
const third = () => person('ben', BEN.id).wire

for (const checked of [false, true])
  test(`mark verified belongs to the code that was open${checked ? ', also with the next key checked' : ''}`, async () => {
    const tab = await shielded()
    await newKey(tab)
    await until(() => !!tab.thread()?.keysChanged, 'the words never came')
    const next = third()
    const go = checked ? () => undefined : slowCheck()
    await hears(tab, next)
    await settle()
    await tab.dms.verifyPeer('ben', true, BEN.wire)
    assert.deepEqual([!!tab.thread()?.verified, tab.thread()?.keysChanged, pin().verified_kid], [false, true, null])
    go()
    await until(() => pinIs(next), 'the check never ended')
    await settle()
    assert.deepEqual([!!tab.thread()?.verified, tab.thread()?.keysChanged, pin().verified_kid], [false, true, null])
    assert.equal(await tab.send(), TAP_AGAIN)
    assert.deepEqual(sentFor, [])
    assert.equal(await tab.send(), null)
    assert.deepEqual(sentFor, [next.kid])
  })

test('mark verified for the code that was open brings up the words about the next key', async () => {
  const tab = await shielded()
  const go = slowCheck()
  await hears(tab, BEN.wire)
  await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  assert.deepEqual([!!tab.thread()?.verified, tab.thread()?.keysChanged], [false, true])
  go()
  await settle()
  assert.equal(await tab.send(), TAP_AGAIN)
  assert.equal(await tab.send(), null)
})

test('two messages pressed after a mark for an older code both wait', async () => {
  const tab = await shielded()
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  assert.deepEqual(await Promise.all([tab.send(), tab.send()]), [TAP_AGAIN, TAP_AGAIN])
  assert.equal(await tab.send(), null)
})

test('mark verified on the new code after one for the old lets the next message go', async () => {
  const tab = await shielded()
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  await tab.dms.verifyPeer('ben', true, BEN.wire)
  assert.deepEqual([tab.thread()?.verified, tab.thread()?.keysChanged, pin().verified_kid], [true, false, BEN.wire.kid])
  assert.equal(await tab.send(), null)
})

test('mark verified holds when the key that was open is on show again', async () => {
  const tab = await shielded()
  await hears(tab, BEN.wire)
  await settle()
  await hears(tab, OLD_BEN.wire)
  await settle()
  await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  assert.deepEqual([tab.thread()?.verified, tab.thread()?.keysChanged, pin().verified_kid], [true, false, OLD_BEN.wire.kid])
  assert.equal(await tab.send(), null)
})

test('mark verified pressed while the key is checked is kept, also after a reload', async () => {
  const tab = await shielded()
  const go = slowCheck()
  await newKey(tab)
  const marking = tab.dms.verifyPeer('ben', true, BEN.wire)
  await settle()
  assert.equal(!!tab.thread()?.verified, false)
  go()
  await marking
  await settle()
  assert.deepEqual([tab.thread()?.verified, tab.thread()?.keysChanged, pin().kid, pin().verified_kid], [true, false, BEN.wire.kid, BEN.wire.kid])
  assert.equal((await open()).thread()?.verified, true)
  assert.equal(await tab.send(), null)
})

test('a key that moves while mark verified waits is not marked', async () => {
  const tab = await shielded()
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  const go = slowCheck()
  const marking = tab.dms.verifyPeer('ben', true, BEN.wire)
  await settle()
  const next = third()
  await hears(tab, next)
  go()
  await marking
  await settle()
  assert.deepEqual([!!tab.thread()?.verified, tab.thread()?.keysChanged, pin().verified_kid], [false, true, null])
  assert.equal(await tab.send(), TAP_AGAIN)
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [next.kid])
})

test('a key that moves while the check of mark verified never ends is told', async () => {
  const tab = await shielded()
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  const go = slowCheck()
  await waitsOut(async (tooLate) => {
    const marking = tab.dms.verifyPeer('ben', true, BEN.wire)
    await settle()
    await hears(tab, OLD_BEN.wire)
    await tooLate()
    await marking
  })
  assert.deepEqual([!!tab.thread()?.verified, tab.thread()?.keysChanged], [false, true])
  go()
  await settle()
  assert.equal(await tab.send(), TAP_AGAIN)
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [OLD_BEN.wire.kid])
})

for (const [what, late] of [
  ['breaks', false],
  ['never ends', true]
] as const)
  test(`mark verified shows nothing when the check ${what}`, async () => {
    const tab = await shielded()
    const peers = disk.get('peers')!
    const go = late ? slowCheck() : () => undefined
    if (!late) disk.delete('peers')
    await newKey(tab)
    await waitsOut(async (tooLate) => {
      const marking = tab.dms.verifyPeer('ben', true, BEN.wire)
      if (late) await tooLate()
      await marking
    })
    assert.equal(!!tab.thread()?.verified, false)
    disk.set('peers', peers)
    go()
    await settle()
    assert.deepEqual([!!tab.thread()?.verified, pin().verified_kid], [false, null])
    const first = await tab.send()
    if (first !== null) assert.equal(await tab.send(), null)
    assert.deepEqual(sentFor, [BEN.wire.kid])
  })

test('not verified takes the mark away, also after a reload', async () => {
  const tab = await shielded()
  await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  assert.deepEqual([tab.thread()?.verified, pin().verified_kid], [true, OLD_BEN.wire.kid])
  await tab.dms.verifyPeer('ben', false, OLD_BEN.wire)
  assert.deepEqual([tab.thread()?.verified, pin().verified_kid], [false, null])
  assert.equal(!!(await open()).thread()?.verified, false)
  assert.equal(await tab.send(), null)
})

test('not verified for an older code leaves the words about the next key up', async () => {
  const tab = await shielded()
  await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  await newKey(tab)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  await tab.dms.verifyPeer('ben', false, OLD_BEN.wire)
  assert.deepEqual([tab.thread()?.verified, tab.thread()?.keysChanged], [false, true])
})

for (const reads of [false, true])
  test(`a mark for one key never shows on the next while it is checked${reads ? ', also when the chat loads again' : ''}`, async () => {
    const tab = await shielded()
    await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
    const go = slowCheck()
    if (reads) {
      bensKey = BEN.wire
      tab.dms.patchThread('ben', { loaded: false })
      await tab.dms.loadThread('ben')
    } else await newKey(tab)
    assert.deepEqual([tab.thread()?.keys?.them?.kid, tab.thread()?.verified], [BEN.wire.kid, false])
    go()
    await settle()
    assert.deepEqual([tab.thread()?.verified, tab.thread()?.keysChanged], [false, true])
  })

test('another account never gets a mark from this one', async () => {
  const tab = await shielded()
  const go = slowCheck()
  const marking = tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  await settle()
  holdPeer = null
  await catComesIn(tab, OLD_BEN.wire)
  const was = tab.thread()
  go()
  await marking
  await settle()
  assert.deepEqual([tab.thread(), !!was?.verified, pin().verified_kid], [was, false, null])
})

test('a badge belongs to the key on show', async () => {
  const tab = await shielded()
  await tab.dms.verifyPeer('ben', true, OLD_BEN.wire)
  await settle()
  const go = slowCheck()
  tab.dms.patchThread('ben', { loaded: false })
  void tab.dms.loadThread('ben')
  await settle()
  holdPeer = null
  await hears(tab, BEN.wire)
  await until(() => !!tab.thread()?.keysChanged, 'the words never came')
  go()
  await settle()
  assert.deepEqual([tab.thread()?.verified, tab.thread()?.keysChanged], [false, true])
})

test('a chat still loading older lines looks at its key too', async () => {
  lines = { ann: [row(1, 'ben', 'hi')] }
  const tab = await shielded()
  const { wait, open: go } = gate()
  tab.store.set(tab.dms.dmActiveAtom, 'ben')
  tab.store.set(tab.dms.dmOpenAtom, true)
  tab.store.set(tab.dms.dmReadingAtom, 'ben')
  tab.dms.patchThread('ben', { loaded: false })
  lines = { ann: Array.from({ length: 100 }, (_, i) => row(500 + i, 'ben', 'hi')) }
  bensKey = BEN.wire
  let asks = 0
  hold = (path) => (path === '/api/dm/ben' && ++asks > 1 ? wait : null)
  const loading = tab.dms.loadThread('ben')
  await until(() => asks === 2, 'never asked for older lines')
  await settle()
  assert.deepEqual([tab.thread()?.keys?.them?.kid, tab.thread()?.keysChanged], [BEN.wire.kid, true])
  hold = null
  lines = { ann: [] }
  go()
  await loading
})

test('turning private chat on sends nothing when the check never ends', async () => {
  const tab = await shielded()
  on = false
  asked = true
  const go = slowCheck()
  await newKey(tab)
  assert.equal(await timedOut(() => tab.dms.toggleShield('ben', true)), 'failed')
  assert.deepEqual([did(ACCEPT), on, tab.words()], [0, false, TOO_LONG])
  go()
})

test('locking while a key is checked sends nothing', async () => {
  const tab = await shielded()
  const go = slowCheck()
  const sending = tab.send()
  await settle()
  await tab.shield.lockShield()
  go()
  assert.equal(await sending, 'unlock private messages first')
  assert.deepEqual([sentFor, tab.prompt()], [[], 'unlock'])
})

for (const [what, ends] of [
  ['works', false],
  ['never ends', true]
] as const)
  test(`another account never gets a message or words from a check that ${what}`, async () => {
    const tab = await shielded()
    const go = slowCheck()
    await newKey(tab)
    await waitsOut(async (tooLate) => {
      const sending = tab.send()
      await settle()
      holdPeer = null
      await catComesIn(tab, BEN.wire)
      const was = tab.thread()
      if (ends) await tooLate()
      else go()
      assert.equal(await sending, 'could not load the chat')
      await settle()
      assert.deepEqual([sentFor, tab.words(), tab.prompt(), tab.thread()], [[], undefined, undefined, was])
    })
    go()
    assert.equal(await tab.send(), null)
    assert.deepEqual(sentFor, [BEN.wire.kid])
  })

const NOT_LOADED = 'could not load the chat'
const CHAT = '/api/dm/ben'
const row = (id: number, from: string, text: string, more: Frame = {}) => ({ id, from, to: from === 'ben' ? cookie.name : 'ben', text, at: id, images: [], reply: null, ...more })
const file = (mime: string) => ({ id: '55555555-5555-4555-8555-555555555555', key: 'k'.repeat(43), iv: 'i'.repeat(16), sha256: 'a'.repeat(64), mime, bytes: 9, token: 'token' })
const picture = { images: [file('image/webp')], video: null, audio: null }
const voice = { images: [], video: null, audio: { ...file('audio/webm'), duration_ms: 900, peaks: [1, 2] } }
const cached = () => [...(disk.get('cache') ?? [])]
const keysChanged = () => Response.json({ error: 'keys changed', keys: { me: ANN.wire, them: BEN.wire } }, { status: 409 })
const later = () => Response.json({ error: 'try later' }, { status: 503 })

type Opened = Awaited<ReturnType<typeof open>>
interface Ask {
  what: string
  path: string
  press: (tab: Opened) => Promise<unknown> | void
  shield?: boolean
  yes?: () => Response
}
const mine = (tab: Opened) => tab.thread()!.lines.find((line) => line.id === 7)!
const sealedAsks: Ask[] = [
  { what: 'a private message', path: CHAT, shield: true, press: (tab) => tab.dms.sendDm('ben', 'hello') },
  { what: 'a private picture', path: CHAT, shield: true, press: (tab) => tab.dms.sendDm('ben', '', [], null, null, null, picture) },
  { what: 'a private voice message', path: CHAT, shield: true, press: (tab) => tab.dms.sendDm('ben', '', [], null, null, null, voice) }
]
const asks: Ask[] = [
  ...sealedAsks,
  { what: 'a readable message', path: CHAT, press: (tab) => tab.dms.sendDm('ben', 'hello') },
  { what: 'a readable picture', path: CHAT, press: (tab) => tab.dms.sendDm('ben', '', ['55555555-5555-4555-8555-555555555555']) },
  { what: 'a readable voice message', path: CHAT, press: (tab) => tab.dms.sendDm('ben', '', [], null, null, '55555555-5555-4555-8555-555555555555') },
  { what: 'a mood', path: CHAT, press: (tab) => tab.dms.sendMascot('ben', 'wave'), yes: () => Response.json(row(60, 'ann', '', { mascot: 'wave' }), { status: 201 }) },
  { what: 'a nudge', path: `${SHIELD}/nudge`, press: (tab) => tab.dms.nudgeShield('ben'), yes: () => Response.json(row(60, 'ann', 'nudge'), { status: 201 }) },
  { what: 'an ask for private chat', path: `${SHIELD}/request`, press: (tab) => tab.dms.askShield('ben'), yes: () => Response.json({ pending: { by: 'ann', at: 5 } }) },
  { what: 'an ask taken back', path: `${SHIELD}/cancel`, press: (tab) => tab.dms.dropShieldAsk('ben', 'cancel') },
  { what: 'private chat turned off in settings', path: `${SHIELD}/off`, shield: true, press: (tab) => tab.dms.turnOffChatShield('ben'), yes: () => Response.json({ on: false, by: 'ann', at: 5, id: 60 }) },
  { what: 'a reaction', path: `${CHAT}/react`, press: (tab) => tab.dms.reactDm('ben', mine(tab), 'wave'), yes: () => Response.json({ id: 7, reactions: [] }) },
  { what: 'a hidden link card', path: `${CHAT}/embed/hide`, press: (tab) => tab.dms.hideDmEmbed('ben', mine(tab)) },
  { what: 'a deleted message', path: `${CHAT}/delete`, press: (tab) => tab.dms.deleteDm('ben', mine(tab)) },
  { what: 'old messages deleted', path: `${CHAT}/delete-plaintext`, press: (tab) => tab.dms.deleteMyPlaintext('ben') }
]

async function pressed({ path, press, shield = false }: Ask) {
  bensKey = OLD_BEN.wire
  on = shield
  media = true
  lines = { ann: [row(7, 'ann', 'from ann')], cat: [row(8, 'ben', 'hi cat'), row(9, 'cat', 'hi ben')] }
  const tab = await open()
  const { wait, open: go } = gate()
  let held = false
  hold = (asked, method) => {
    if (asked !== path || method === 'GET' || held) return null
    held = true
    return wait
  }
  const done = press(tab)
  await until(() => held, 'never sent')
  hold = null
  asked = false
  return { tab, done, go }
}

async function landsNowhere(tab: Opened, done: unknown, go: () => void, path: string, says: (() => Response) | undefined) {
  const was = tab.thread()
  const last = tab.store.get(tab.dms.dmsAtom)
  const kept = cached()
  if (says) answers = (asks) => (asks === path ? says() : null)
  go()
  const result = await done
  await settle()
  answers = null
  assert.deepEqual([tab.thread(), tab.words(), tab.prompt(), tab.store.get(tab.dms.dmsAtom)], [was, undefined, undefined, last])
  assert.deepEqual(cached(), kept)
  return result
}

for (const ask of asks)
  for (const [answer, says] of [
    ['yes', ask.yes],
    ['a refusal', later]
  ] as const)
    test(`an answer belongs to the account that asked: ${ask.what}, ${answer}`, async () => {
      const { tab, done, go } = await pressed(ask)
      await catComesIn(tab, BEN.wire)
      await landsNowhere(tab, done, go, ask.path, says)
    })

for (const ask of sealedAsks) {
  test(`an answer belongs to the account that asked: ${ask.what}, keys changed`, async () => {
    const { tab, done, go } = await pressed(ask)
    await catComesIn(tab, OLD_BEN.wire)
    const pins = new Map(disk.get('peers'))
    assert.equal(await landsNowhere(tab, done, go, ask.path, keysChanged), NOT_LOADED)
    assert.deepEqual(disk.get('peers'), pins)
  })

  test(`an answer belongs to the account that asked: ${ask.what}, signed out`, async () => {
    const { tab, done, go } = await pressed(ask)
    await tab.auth.logout()
    await settle()
    assert.equal(await landsNowhere(tab, done, go, ask.path, undefined), null)
    assert.equal(tab.thread(), undefined)
  })

  for (const [when, breaks] of [
    ['still locked', false],
    ['with the refresh failing', true]
  ] as const)
    test(`an answer belongs to the account that asked: ${ask.what}, the next account ${when}`, async () => {
      const { tab, done, go } = await pressed(ask)
      await tab.auth.logout()
      cookie = CAT
      if (breaks) failing = (path) => path !== '/api/login' && path !== CHAT
      await tab.auth.login('cat', 'password')
      if (!breaks) await until(() => tab.store.get(tab.state.shieldStateAtom) === 'locked', 'the shield never loaded for cat')
      tab.dms.openDmWith('ben')
      await until(() => !!tab.thread()?.loaded, 'the chat never loaded')
      await settle()
      assert.equal(await landsNowhere(tab, done, go, ask.path, undefined), null)
    })
}

test('an answer belongs to the account that asked: a search finds only its own words', async () => {
  const { tab, done, go } = await pressed(sealedAsks[0]!)
  await catComesIn(tab, BEN.wire)
  await landsNowhere(tab, done, go, CHAT, undefined)
  const { searchHere } = await tab.src<typeof import('../src/infra/shield/dm-crypto.ts')>('shield/dm-crypto.ts')
  assert.deepEqual(await searchHere('ben', 'hello'), [])
})

test('an answer belongs to the account that asked: a key that moved', async () => {
  const tab = await shielded()
  const { wait, open: go } = gate()
  hold = (path) => (path === '/api/shield/keys/ben' ? wait : null)
  tab.socket.hear({ type: 'shield_keys', name: 'ben', user_id: BEN.id, kid: BEN.wire.kid })
  await until(() => did(BENS_KEY) === 1, 'never asked for their key')
  hold = null
  await catComesIn(tab, BEN.wire)
  await landsNowhere(tab, null, go, BENS_KEY, undefined)
  assert.equal(tab.thread()?.keys?.me, CAT.wire.kid)
})

for (const ask of asks.slice(0, 8))
  test(`an answer still lands for the account that asked: ${ask.what}`, async () => {
    const { tab, done, go } = await pressed(ask)
    const { yes } = ask
    if (yes) answers = (path) => (path === ask.path ? yes() : null)
    go()
    assert.ok([null, true].includes((await done) as null | true))
    assert.equal(tab.thread()?.lines.length, 2)
    assert.equal(tab.thread()?.lines.at(-1)?.from, 'ann')
    if (ask.shield) assert.equal(cached().length, 1)
  })

const PLACES: { where: string; sees: boolean; go: (tab: Opened) => void }[] = [
  { where: 'its chat open', sees: true, go: () => undefined },
  { where: 'another chat open', sees: false, go: (tab) => tab.dms.selectDm('dan') },
  { where: 'the chat closed', sees: false, go: (tab) => tab.dms.hideDms() },
  { where: 'the tab hidden', sees: false, go: () => void Object.assign(document, { visibilityState: 'hidden' }) }
]
for (const { where, sees, go } of PLACES) {
  const from = async (tab: Opened, press: () => Promise<unknown>, wait?: { over: () => void; begun: () => Promise<void> }) => {
    try {
      tab.dms.dmsShown()
      tab.dms.openDmWith('ben')
      await settle()
      if (!wait) go(tab)
      const done = press()
      if (wait) {
        await wait.begun()
        go(tab)
        wait.over()
      }
      return await done
    } finally {
      Object.assign(document, { visibilityState: 'visible' })
    }
  }

  test(`a readable message and a mood say whether they are sent with ${where}`, async () => {
    const tab = await open()
    assert.equal(await from(tab, () => tab.dms.sendDm('ben', 'hello')), null)
    assert.equal(await from(tab, () => tab.dms.sendMascot('ben', 'wave')), null)
    assert.deepEqual(onScreen, [sees, sees])
  })

  test(`a private message that waits for the key check says whether it goes with ${where}`, async () => {
    const tab = await shielded()
    assert.equal(await from(tab, tab.send, { over: slowCheck(), begun: settle }), null)
    assert.deepEqual([sentFor, onScreen], [[OLD_BEN.wire.kid], [sees]])
  })

  test(`an accept that waits for their key says whether it goes with ${where}`, async () => {
    const tab = await askedAfterOpening()
    const key = gate()
    let waits = false
    hold = (path) => (path === '/api/shield/keys/ben' ? ((waits = true), key.wait) : null)
    const accepted = await from(tab, () => tab.dms.acceptShield('ben'), { over: key.open, begun: () => until(() => waits, 'never asked for their key') })
    assert.deepEqual([accepted, on, onScreen], [true, true, [sees]])
  })
}

for (const [what, start, press] of [
  ['words', open, (tab) => tab.dms.sendDm('ben', 'hello')],
  ['a private message', shielded, (tab) => tab.dms.sendDm('ben', 'hello')],
  ['private chat turned on', askedAfterOpening, (tab) => tab.dms.acceptShield('ben')],
  ['private chat turned off', shielded, (tab) => ((asked = true), tab.dms.toggleShield('ben', false))]
] as [string, () => ReturnType<typeof open>, (tab: Awaited<ReturnType<typeof open>>) => Promise<unknown>][])
  test(`${what} says the last message its page had shown`, async () => {
    lines = { ann: [{ id: 7, from: 'ben', to: 'ann', text: 'hi', at: 1, images: [], reply: null }] }
    const tab = await start()
    tab.dms.dmsShown()
    tab.dms.openDmWith('ben')
    await settle()
    await press(tab)
    assert.deepEqual([onScreen, drawnTo], [[true], [7]])
  })

test('a message goes out sealed when their key cannot be stored', async () => {
  peersFull = true
  const tab = await shielded()
  assert.equal(await tab.send(), null)
  assert.equal(await tab.send(), null)
  assert.deepEqual([sentFor, tab.words(), tab.thread()?.keysChanged], [[OLD_BEN.wire.kid, OLD_BEN.wire.kid], undefined, undefined])
  assert.equal(disk.get('peers')!.size, 0)
})

for (const known of [false, true])
  test(`a changed key that cannot be stored is told once${known ? ', also against one stored before' : ''}`, async () => {
    peersFull = !known
    const tab = await shielded()
    peersFull = true
    assert.equal(await tab.send(), null)
    await newKey(tab)
    await until(() => !!tab.thread()?.keysChanged, 'the words never came')
    tab.dms.seenKeysChanged('ben')
    const next = person('ben', BEN.id).wire
    answers = (path) => (path === '/api/dm/ben' ? Response.json({ error: 'keys changed', keys: { me: ANN.wire, them: next } }, { status: 409 }) : null)
    assert.equal(await tab.send(), TAP_AGAIN)
    answers = null
    assert.equal(tab.thread()?.keysChanged, true)
    assert.equal(await tab.send(), null)
    assert.equal(await tab.send(), null)
    assert.deepEqual(sentFor, [OLD_BEN.wire.kid, next.kid, next.kid])
    if (known) assert.ok(pinIs(OLD_BEN.wire))
  })

test('a message pressed before a changed key that cannot be stored was told waits for another press', async () => {
  peersFull = true
  const tab = await shielded()
  tab.store.set(tab.dms.dmThreadsAtom, {})
  bensKey = BEN.wire
  const loading = tab.dms.loadThread('ben')
  assert.equal(await tab.send(), TAP_AGAIN)
  await loading
  assert.deepEqual([sentFor, tab.thread()?.keysChanged], [[], true])
  assert.equal(await tab.send(), null)
  assert.deepEqual(sentFor, [BEN.wire.kid])
})

test('a key stored on an earlier visit is told as changed on every visit that cannot store the new one', async () => {
  await shielded()
  peersFull = true
  bensKey = BEN.wire
  for (let visit = 0; visit < 2; visit++) {
    const tab = await open()
    assert.equal(tab.thread()?.keysChanged, true)
    assert.ok(pinIs(OLD_BEN.wire))
  }
})

test('a key held for the visit is stored as soon as it can be, and a later visit compares with it', async () => {
  peersFull = true
  const tab = await shielded()
  assert.equal(await tab.send(), null)
  peersFull = false
  assert.equal(await tab.send(), null)
  assert.ok(pinIs(OLD_BEN.wire))
  bensKey = BEN.wire
  const later = await open()
  assert.equal(later.thread()?.keysChanged, true)
})

const pinsOf = async (tab: Pick<Tab, 'src'>) => {
  const { pinPeer, markVerified, markTold } = await tab.src<typeof import('../src/infra/shield/dm-store.ts')>('shield/dm-store.ts')
  const { fromWire } = await import('../src/infra/shield/keys.ts')
  return { check: async (key: Wire) => (await pinPeer(fromWire(key)!)).pin, look: (key: Wire) => pinPeer(fromWire(key)!), verify: (key: Wire) => markVerified(BEN.id, key.kid), told: (key: Wire) => markTold(BEN.id, key.kid) }
}
const noteOf = () => {
  const { kid, verified_kid, untold } = disk.get('peers')!.get(BEN.id) as { kid: string; verified_kid: string | null; untold?: boolean }
  return { kid, verified: verified_kid === kid, untold: !!untold }
}

for (const older of [false, true])
  test(`a key held in one tab is compared with the one another tab stored meanwhile${older ? ', also with one stored before both' : ''}`, async () => {
    peersFull = !older
    const tab = await shielded()
    const [one, two] = [await pinsOf(tab), await pinsOf(await open())]
    const next = person('ben', BEN.id).wire
    peersFull = true
    if (older) assert.equal(await one.check(BEN.wire), 'changed')
    const held = older ? BEN.wire : OLD_BEN.wire
    peersFull = false
    assert.equal(await two.check(next), 'changed')
    assert.equal(await two.verify(next), true)
    assert.deepEqual(await one.look(held), { pin: 'changed', verified: false, untold: true })
    assert.deepEqual(noteOf(), { kid: held.kid, verified: false, untold: true })
    bensKey = held
    const later = await open()
    assert.equal(await later.dms.sendDm('ben', 'hello'), TAP_AGAIN)
    assert.deepEqual([sentFor, later.thread()?.keysChanged], [[], true])
    assert.equal(await later.dms.sendDm('ben', 'hello'), null)
    assert.deepEqual(sentFor, [held.kid])
  })

test('a key held in one tab leaves the same key as another tab stored it', async () => {
  peersFull = true
  const [one, two] = [await pinsOf(await shielded()), await pinsOf(await open())]
  peersFull = false
  assert.equal(await two.check(OLD_BEN.wire), 'same')
  assert.equal(await two.verify(OLD_BEN.wire), true)
  for (let i = 0; i < 2; i++) assert.deepEqual(await one.look(OLD_BEN.wire), { pin: 'same', verified: true, untold: false })
  assert.deepEqual(noteOf(), { kid: OLD_BEN.wire.kid, verified: true, untold: false })
})

for (const older of [false, true])
  test(`a key held for the visit counts alone while the stored one cannot be read${older ? ', also with one stored before' : ''}`, async () => {
    peersFull = !older
    const { check, look } = await pinsOf(await shielded())
    peersFull = true
    if (older) assert.equal(await check(BEN.wire), 'changed')
    const held = older ? BEN.wire : OLD_BEN.wire
    const next = person('ben', BEN.id).wire
    peersUnread = true
    assert.equal(await check(held), 'same')
    assert.equal(await check(next), 'changed')
    peersUnread = false
    assert.equal(await check(next), 'same')
    peersFull = false
    assert.deepEqual(await look(next), { pin: 'same', verified: false, untold: true })
    assert.equal(noteOf().kid, next.kid)
  })

test('a check with nothing held stops when the stored key cannot be read', async () => {
  const { check } = await pinsOf(await shielded())
  peersUnread = true
  await assert.rejects(check(OLD_BEN.wire))
  await assert.rejects(check(BEN.wire))
})

test('a key told while it was held is stored as told, and is no longer held', async () => {
  const { check, look, told } = await pinsOf(await shielded())
  peersFull = true
  assert.equal(await check(BEN.wire), 'changed')
  await told(BEN.wire)
  peersFull = false
  assert.deepEqual(await look(BEN.wire), { pin: 'same', verified: false, untold: false })
  assert.deepEqual(noteOf(), { kid: BEN.wire.kid, verified: false, untold: false })
  peersUnread = true
  await assert.rejects(check(BEN.wire))
})

test('a key that was stored leaves another one held meanwhile', async () => {
  const { check } = await pinsOf(await shielded())
  const next = person('ben', BEN.id).wire
  const rows = disk.get('peers')!
  let reads = 0
  peersFull = true
  rows.get = (key) => {
    if (++reads === 4) peersFull = false
    return Map.prototype.get.call(rows, key)
  }
  assert.deepEqual(await Promise.all([check(BEN.wire), check(next)]), ['changed', 'changed'])
  assert.equal(noteOf().kid, next.kid)
  peersUnread = true
  assert.equal(await check(BEN.wire), 'same')
})

for (const full of [false, true])
  test(`two keys checked at the same moment are compared with each other${full ? ', also when none can be stored' : ''}`, async () => {
    const { check } = await pinsOf(await shielded())
    disk.get('peers')!.clear()
    peersFull = full
    assert.deepEqual((await Promise.all([check(OLD_BEN.wire), check(BEN.wire)])).sort(), ['changed', 'first'])
  })

test('a key another tab stores during a check is compared too', async () => {
  const [one, two] = [await pinsOf(await shielded()), await pinsOf(await open())]
  const next = person('ben', BEN.id).wire
  assert.deepEqual(await Promise.all([one.look(BEN.wire), two.look(BEN.wire)]), Array(2).fill({ pin: 'changed', verified: false, untold: true }))
  disk.get('peers')!.clear()
  assert.deepEqual((await Promise.all([one.check(BEN.wire), two.check(next)])).sort(), ['changed', 'first'])
})

test('an accept and a turn on work when their key cannot be stored', async () => {
  peersFull = true
  const tab = await askedAfterOpening()
  assert.equal(await tab.dms.acceptShield('ben'), true)
  assert.deepEqual([did(ACCEPT), on, tab.words()], [1, true, undefined])
  asked = true
  assert.equal(await tab.dms.toggleShield('ben', true), 'ok')
})

test('an accept with a changed key that cannot be stored stops first', async () => {
  const tab = await askedAfterOpening()
  disk.get('peers')!.set(BEN.id, pinned(OLD_BEN.wire))
  peersFull = true
  assert.equal(await tab.dms.acceptShield('ben'), false)
  assert.deepEqual([did(ACCEPT), on, tab.thread()?.keysChanged, tab.words()], [0, false, true, CHECK_CODE])
  assert.equal(await tab.dms.acceptShield('ben'), true)
})

for (const [how, leave] of [
  ['a lock', (tab: Tab) => tab.shield.lockShield()],
  ['a log out', (tab: Tab) => tab.auth.logout()],
  ['another account', (tab: Tab) => catComesIn(tab, null)]
] as const)
  for (const late of [false, true])
    test(`${how} empties the keys held for the visit${late ? ', also one still being checked' : ''}`, async () => {
      peersFull = true
      const tab = await shielded()
      const { pinPeer } = await tab.src<typeof import('../src/infra/shield/dm-store.ts')>('shield/dm-store.ts')
      const { fromWire } = await import('../src/infra/shield/keys.ts')
      const [old, now] = [fromWire(OLD_BEN.wire)!, fromWire(BEN.wire)!]
      assert.equal((await pinPeer(old)).pin, 'same')
      assert.equal((await pinPeer(now)).pin, 'changed')
      const other = fromWire(CAT.wire)!
      const go = slowCheck()
      const checking = late ? pinPeer(other) : null
      await settle()
      if (!late) go()
      await leave(tab)
      go()
      await checking
      await settle()
      assert.equal((await pinPeer(old)).pin, 'first')
      assert.equal((await pinPeer({ ...other, kid: old.kid })).pin, 'first')
    })
