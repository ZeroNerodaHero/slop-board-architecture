import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { dropTimers, pass, passSeconds, startClock } from './clock.ts'
import { settle } from './quiet.ts'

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

const { sealDm } = await import('../src/infra/shield/envelope.ts')
const { textInner } = await import('../src/infra/shield/inner.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner } = await import('../src/infra/shield/primitives.ts')

class Ears extends EventTarget {
  all: [string, EventListener][] = []
  override addEventListener(kind: string, run: EventListener) {
    this.all.push([kind, run])
    super.addEventListener(kind, run)
  }
  clear() {
    for (const [kind, run] of this.all.splice(0)) this.removeEventListener(kind, run)
  }
}
const heard = new Ears()
const page = Object.assign(new Ears(), { visibilityState: 'visible' })
const kept = new Map<string, string>()
const disk = new Map<string, Map<string, unknown>>()
const answer = <T>(result: T, tx: { oncomplete: (() => void) | null }) => {
  const request = { result, onsuccess: null as (() => void) | null, onerror: null }
  setImmediate(() => {
    request.onsuccess?.()
    setImmediate(() => tx.oncomplete?.())
  })
  return request
}
const database = {
  version: 1,
  get objectStoreNames() {
    return [...disk.keys()]
  },
  createObjectStore: (name: string) => void disk.set(name, new Map()),
  close: () => undefined,
  transaction: () => {
    const tx = {
      oncomplete: null as (() => void) | null,
      objectStore: (name: string) => {
        const rows = disk.get(name)!
        return {
          get: (key: string) => answer(rows.get(key), tx),
          getKey: (key: string) => answer(rows.has(key) ? key : undefined, tx),
          count: () => answer(rows.size, tx),
          put: (value: unknown, key: string) => answer(void rows.set(key, value), tx),
          delete: (key: string) => answer(void rows.delete(key), tx),
          clear: () => answer(rows.clear(), tx),
          getAll: ({ lo, hi }: { lo: string; hi: string }) => answer([...rows].filter(([key]) => key >= lo && key <= hi).sort().map(([, row]) => row), tx)
        }
      }
    }
    return tx
  }
}
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(heard, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: page,
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      kept.set(key, value)
      heard.dispatchEvent(new Event('storage'))
    },
    removeItem: (key: string) => void kept.delete(key)
  },
  IDBKeyRange: { bound: (lo: string, hi: string) => ({ lo, hi }) },
  indexedDB: {
    databases: async () => [{ name: 'shield' }],
    open: () => {
      const request = { result: database, onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null }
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
  const keys = derive(phrase, id)
  const pub = publicOf(keys, id, 1)
  return { name, id, phrase, signer: rawSigner(keys, id), pub, wire: toWire(pub) }
}
const ANN = person('ann', '11111111-1111-4111-8111-111111111111')
const BEN = person('ben', '22222222-2222-4222-8222-222222222222')
const CAT = person('cat', '33333333-3333-4333-8333-333333333333')
const CONFIG = '/api/shield/config'
const ME = '/api/shield/me'
const line = { id: 1, from: 'ben', to: 'ann', text: '', at: Date.now(), sealed: (await sealDm(BEN.signer, ANN.pub, textInner('hello from ben'))).wire }

type Fault = { path: string; who?: typeof ANN; times: number; status?: number; late?: Promise<unknown> }
let cookie: typeof ANN | null = ANN
let enabled = true
let faults: Fault[] = []
let asked: { path: string; at: number }[] = []
let posted: Record<string, unknown>[] = []
let running = 0
let most = 0
const asks = (path: string) => asked.filter((one) => one.path === path).length

const never = (signal?: AbortSignal | null) =>
  new Promise<never>((_, fail) => signal?.addEventListener('abort', () => fail(signal.reason ?? new DOMException('gone', 'AbortError'))))

const said = async (path: string, who: typeof ANN | null, init: RequestInit): Promise<Response> => {
  if (path === '/api/me') return Response.json({ id: who?.id ?? null, name: who?.name ?? null })
  if (path === '/api/login') {
    cookie = (JSON.parse(String(init.body)) as { name: string }).name === 'cat' ? CAT : ANN
    return Response.json({ id: cookie.id, name: cookie.name })
  }
  if (path === '/api/logout') {
    cookie = null
    return Response.json(null)
  }
  if (path === CONFIG)
    return Response.json({ enabled: { keys: enabled, dms: enabled, media: false, groups: false, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'localhost' })
  if (path === ME) return Response.json({ key: who?.wire ?? null, history: [], logins: 1 })
  if (path === '/api/dms') return Response.json([{ id: BEN.id, name: 'ben', avatar: null, verified: true, bio: '', presence: 'online', unread: 0, last: { ...line, sealed: true }, shield_on: true }])
  if (path === '/api/dm/ben' && init.method === 'POST') {
    posted.push(JSON.parse(String(init.body)) as Record<string, unknown>)
    return Response.json({ id: 900 + posted.length, from: who?.name, to: 'ben', text: '', at: Date.now(), ...posted.at(-1) }, { status: 201 })
  }
  if (path === '/api/dm/ben') return Response.json({ name: 'ben', friends: true, lines: [line], shield: { on: true, by: 'ann', at: 1 }, keys: { me: who?.wire.kid, them: BEN.wire } })
  return Response.json({})
}
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://localhost').pathname
  const who = cookie
  const ours = path === CONFIG || path === ME
  if (ours) {
    asked.push({ path, at: Date.now() })
    most = Math.max(most, ++running)
  }
  try {
    const fault = faults.find((one) => one.path === path && one.times > 0 && (!one.who || one.who === who))
    if (fault) {
      fault.times--
      if (fault.status) return Response.json({ error: 'no' }, { status: fault.status })
      if (!fault.late) return await never(init.signal)
      await Promise.race([fault.late, never(init.signal)])
    }
    return await said(path, who, init)
  } finally {
    if (ours) running--
  }
}) as typeof fetch

let tabs = 0
async function open() {
  const tag = `?tab=l${tabs++}`
  const src = <T>(file: string) => import(new URL(`../src/infra/${file}${tag}`, import.meta.url).href) as Promise<T>
  const { store } = await src<typeof import('../src/infra/store.ts')>('store.ts')
  const auth = await src<typeof import('../src/infra/atoms/auth-atoms.ts')>('atoms/auth-atoms.ts')
  const state = await src<typeof import('../src/infra/atoms/shield-state.ts')>('atoms/shield-state.ts')
  const dms = await src<typeof import('../src/infra/atoms/dm-atoms.ts')>('atoms/dm-atoms.ts')
  const shield = await src<typeof import('../src/infra/atoms/shield-atoms.ts')>('atoms/shield-atoms.ts')
  await src('shield/dm-crypto.ts')
  const { followLogin } = await src<typeof import('../src/infra/atoms/profile-atoms.ts')>('atoms/profile-atoms.ts')
  followLogin()
  const shown = () => store.get(state.shieldStateAtom)
  const states: string[] = []
  store.sub(state.shieldStateAtom, () => states.push(shown()))
  await auth.loadMe()
  await settle()
  return {
    store,
    auth,
    state,
    dms,
    shield,
    shown,
    states,
    chat: async () => {
      await dms.loadDms()
      await dms.loadThread('ben')
      await settle()
    },
    text: () => store.get(dms.dmThreadsAtom).ben?.lines[0]?.text
  }
}

const keysHere = async () => {
  const first = await open()
  assert.equal(first.shown(), 'locked')
  assert.equal(await first.shield.unlockShield(ANN.phrase), 'ok')
  await settle()
  heard.clear()
  page.clear()
  asked = []
  most = 0
}
const lose = (path: string, more: Partial<Fault> = {}) => void faults.push({ path, times: 1, status: 502, ...more })
const come = (what: 'online' | 'focus') => heard.dispatchEvent(new Event(what))
const show = (visibilityState: 'visible' | 'hidden') => {
  page.visibilityState = visibilityState
  page.dispatchEvent(new Event('visibilitychange'))
}
const wait = async (seconds: number) => {
  await passSeconds(seconds)
  await settle()
}

startClock()
beforeEach(async () => {
  await settle()
  dropTimers()
  heard.clear()
  page.clear()
  page.visibilityState = 'visible'
  kept.clear()
  disk.clear()
  cookie = ANN
  enabled = true
  faults = []
  asked = []
  posted = []
  running = 0
  most = 0
})
after(() => setImmediate(() => process.exit()))

for (const [name, path] of [
  ['config', CONFIG],
  ['me', ME]
] as const) {
  for (const status of [502, 429]) {
    test(`${name} answers ${status} once: the chat opens with the keys of this browser, without a send`, async () => {
      await keysHere()
      lose(path, { status })
      const tab = await open()
      await tab.chat()
      assert.equal(tab.shown(), 'hidden')
      await wait(2)
      assert.equal(tab.shown(), 'ready')
      assert.equal(tab.text(), 'hello from ben')
      assert.equal(asks(path), 2)
      assert.equal(tab.store.get(tab.shield.shieldErrorAtom), '')
      come('focus')
      await wait(60)
      assert.equal(asks(path), 2)
    })
  }

  test(`${name} answers 502 once: without keys the chat says it is locked`, async () => {
    lose(path)
    const tab = await open()
    await tab.chat()
    await wait(2)
    assert.equal(tab.shown(), 'locked')
    assert.equal(asks(path), 2)
  })

  test(`${name} never answers the first time: the chat opens by itself`, async () => {
    await keysHere()
    lose(path, { status: 0 })
    const tab = await open()
    await tab.chat()
    await wait(25)
    assert.equal(tab.shown(), 'ready')
    assert.equal(tab.text(), 'hello from ben')
    assert.equal(asks(path), 2)
  })

  test(`${name} that is only slow is not cut`, async () => {
    await keysHere()
    let come = () => undefined as void
    lose(path, { status: 0, times: 9, late: new Promise<void>((done) => (come = done)) })
    const tab = await open()
    await wait(18)
    come()
    await wait(1)
    assert.equal(tab.shown(), 'ready')
    assert.equal(asks(path), 1)
  })

  test(`${name} stays broken: further and further apart, one at a time, and never plain words`, async () => {
    await keysHere()
    lose(path, { times: Infinity })
    const tab = await open()
    await tab.chat()
    await wait(60)
    const first = asks(path)
    assert.ok(first >= 6 && first <= 10, `${first} asks in the first minute`)
    await wait(600)
    const later = asks(path) - first
    assert.ok(later >= 18 && later <= 21, `${later} asks in ten minutes`)
    assert.equal(most, 1)
    assert.equal(tab.shown(), 'hidden')
    faults = []
    await wait(31)
    assert.equal(tab.shown(), 'ready')
    const all = asked.length
    await wait(120)
    assert.equal(asked.length, all)
  })

  test(`${name} never answers at all: what is asked does not pile up`, async () => {
    await keysHere()
    lose(path, { status: 0, times: Infinity })
    const tab = await open()
    await wait(600)
    assert.equal(tab.shown(), 'hidden')
    assert.ok(most <= 2, `${most} at once`)
    assert.ok(asks(path) <= 20, `${asks(path)} asks`)
  })

  test(`${name} is asked at once when the browser is online again`, async () => {
    await keysHere()
    lose(path, { times: Infinity })
    const tab = await open()
    await wait(100)
    faults = []
    const before = asks(path)
    come('online')
    await pass(2_500)
    await settle()
    assert.equal(asks(path), before + 1)
    assert.equal(tab.shown(), 'ready')
  })

  test(`${name} is not asked in a hidden tab, and once when it is shown`, async () => {
    await keysHere()
    lose(path, { times: 3 })
    const tab = await open()
    show('hidden')
    const before = asks(path)
    await wait(600)
    assert.equal(asks(path), before)
    faults = []
    show('visible')
    await wait(1)
    assert.equal(asks(path), before + 1)
    assert.equal(tab.shown(), 'ready')
  })

  test(`${name} refused for good is not asked again`, async () => {
    lose(path, { status: 403, times: Infinity })
    const tab = await open()
    await wait(300)
    come('online')
    await wait(60)
    assert.equal(asks(path), 1)
    assert.equal(tab.shown(), 'hidden')
  })

  test(`${name} is not asked after a sign out`, async () => {
    await keysHere()
    lose(path, { times: Infinity })
    const tab = await open()
    await wait(3)
    await tab.auth.logout()
    await settle()
    const before = asked.length
    await wait(120)
    come('online')
    await wait(60)
    assert.equal(asked.length, before)
    assert.equal(tab.shown(), 'hidden')
  })

  for (const [how, more] of [
    ['refused', { times: Infinity }],
    ['still on its way', { status: 0, times: Infinity }]
  ] as const) {
    test(`another account is asked for by itself while ${name} of the first is ${how}`, async () => {
      await keysHere()
      lose(path, { ...more, who: ANN })
      const tab = await open()
      await wait(3)
      cookie = CAT
      const first = asked.length
      await tab.auth.reloadMe()
      await wait(2)
      assert.deepEqual(asked.slice(first).map((one) => one.path), [CONFIG, ME])
      assert.equal(tab.store.get(tab.auth.myIdAtom), CAT.id)
      assert.equal(tab.shown(), 'locked')
      assert.equal(tab.store.get(tab.state.shieldMeAtom)?.key?.kid, CAT.wire.kid)
      const before = asked.length
      tab.states.length = 0
      await wait(120)
      assert.equal(asked.length, before)
      assert.equal(tab.shown(), 'locked')
      assert.deepEqual(tab.states, [])
      assert.equal(tab.store.get(tab.state.shieldMeAtom)?.key?.kid, CAT.wire.kid)
      assert.equal(tab.shield.shieldSigner(), null)
    })
  }

  test(`a late answer of ${name} never reaches the next account`, async () => {
    await keysHere()
    let come = () => undefined as void
    lose(path, { status: 0, times: 1, who: ANN, late: new Promise<void>((done) => (come = done)) })
    const tab = await open()
    cookie = CAT
    await tab.auth.reloadMe()
    await wait(2)
    come()
    await wait(60)
    assert.equal(tab.shown(), 'locked')
    assert.equal(tab.store.get(tab.state.shieldMeAtom)?.key?.kid, CAT.wire.kid)
    assert.equal(tab.shield.shieldSigner(), null)
  })

  for (const [how, status] of [
    ['refused', 502],
    ['still on its way', 0]
  ] as const) {
    test(`signing out and in while ${name} is ${how}: each account gets its own answer`, async () => {
      await keysHere()
      lose(path, { status, times: Infinity, who: ANN })
      const tab = await open()
      await wait(3)
      await tab.auth.logout()
      await wait(2)
      assert.equal(await tab.auth.login('cat', 'password'), true)
      await wait(3)
      assert.equal(tab.shown(), 'locked')
      assert.equal(tab.store.get(tab.state.shieldMeAtom)?.key?.kid, CAT.wire.kid)
      await tab.auth.logout()
      await settle()
      faults = []
      assert.equal(await tab.auth.login('ann', 'password'), true)
      await wait(60)
      assert.equal(tab.shown(), 'locked')
      assert.equal(tab.store.get(tab.state.shieldMeAtom)?.key?.kid, ANN.wire.kid)
      assert.equal(tab.shield.shieldSigner(), null)
    })
  }

  test(`the next account loses ${name} while the chats of the first are open`, async () => {
    await keysHere()
    const tab = await open()
    assert.equal(tab.shown(), 'ready')
    lose(path, { who: CAT })
    cookie = CAT
    await tab.auth.reloadMe()
    await wait(3)
    assert.equal(tab.shown(), 'locked')
    assert.equal(tab.store.get(tab.state.shieldMeAtom)?.key?.kid, CAT.wire.kid)
    assert.equal(tab.shield.shieldSigner(), null)
  })

  test(`a lock in another tab holds while ${name} is asked again, and the unlock opens this one too`, async () => {
    await keysHere()
    const other = await open()
    assert.equal(other.shown(), 'ready')
    lose(path, { times: 4 })
    const tab = await open()
    assert.equal(tab.shown(), 'hidden')
    await other.shield.lockShield()
    await settle()
    await wait(30)
    assert.equal(tab.shown(), 'locked')
    assert.ok(!tab.states.includes('ready'), tab.states.join())
    assert.equal(tab.shield.shieldSigner(), null)
    assert.equal(await other.shield.unlockShield(ANN.phrase), 'ok')
    await settle()
    assert.equal(tab.shown(), 'ready')
  })

  test(`a message sent while ${name} is unknown goes out sealed or not at all`, async () => {
    await keysHere()
    lose(path, { times: Infinity })
    const tab = await open()
    await tab.chat()
    const refused = tab.dms.sendDm('ben', 'hi ben')
    await wait(25)
    assert.equal(typeof (await refused), 'string')
    assert.deepEqual(posted, [])
    faults = []
    const sent = tab.dms.sendDm('ben', 'hi again')
    await wait(3)
    assert.equal(await sent, null)
    assert.deepEqual(posted.map((one) => [one.kind, one.text]), [['sealed', undefined]])
  })
}

test('an answer lost right after a lock in another tab is asked for again, and the chats stay locked', async () => {
  await keysHere()
  const other = await open()
  let come = () => undefined as void
  lose(ME, { status: 0, late: new Promise<void>((done) => (come = done)) })
  const tab = await open()
  await other.shield.lockShield()
  await settle()
  lose(ME)
  come()
  await settle()
  await wait(3)
  assert.equal(tab.shown(), 'locked')
  assert.ok(!tab.states.includes('ready'), tab.states.join())
  assert.equal(tab.shield.shieldSigner(), null)
})

test('a site without private messages is asked once', async () => {
  enabled = false
  const tab = await open()
  await wait(300)
  come('online')
  await wait(60)
  assert.deepEqual([asks(CONFIG), asks(ME), tab.shown()], [1, 0, 'hidden'])
})

test('open chats stay open when the settings ask and get no answer', async () => {
  await keysHere()
  const tab = await open()
  await tab.chat()
  tab.states.length = 0
  lose(CONFIG)
  await tab.shield.loadShield()
  await wait(5)
  assert.deepEqual([tab.states, tab.shown(), tab.text()], [[], 'ready', 'hello from ben'])
})

test('chats opened by another ask are not closed when the first one ends without an answer', async () => {
  await keysHere()
  lose(CONFIG, { status: 0 })
  const tab = await open()
  await tab.chat()
  await tab.shield.loadShield()
  await settle()
  assert.equal(tab.shown(), 'ready')
  lose(CONFIG, { status: 0, times: Infinity })
  await wait(90)
  assert.deepEqual([tab.shown(), tab.text()], ['ready', 'hello from ben'])
})
