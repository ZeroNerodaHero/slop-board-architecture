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

const { controlInner, textInner } = await import('../src/infra/shield/inner.ts')
const { openDm, sealDm } = await import('../src/infra/shield/envelope.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner } = await import('../src/infra/shield/primitives.ts')

const MARK = 'shield-lock'
const PAGE = 50
const kept = new Map<string, string>()
let asleep = false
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
const page = Object.assign(new Ears(), {
  visibilityState: 'visible',
  documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
})
const localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => {
    kept.set(key, value)
    if (!asleep) heard.dispatchEvent(new Event('storage'))
  },
  removeItem: (key: string) => void kept.delete(key)
}

type Row = Record<string, unknown>
const sockets: Socket[] = []
class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    setTimeout(() => {
      if (this.readyState === 3) return
      this.readyState = 1
      this.onopen?.()
    }, 1)
  }
  hear(frame: Row) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Row
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}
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
        count: () => answer(rows.size, tx),
        getAll: ({ lo, hi }: { lo: string; hi: string }) => answer([...rows].filter(([key]) => key >= lo && key <= hi).sort().map(([, row]) => row), tx)
      }
    } }
    return tx
  }
})
Object.assign(globalThis, {
  window: Object.assign(heard, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: page,
  localStorage,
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
  const keys = derive(phrase, id)
  return { name, id, phrase, signer: rawSigner(keys, id), pub: publicOf(keys, id, 1), wire: toWire(publicOf(keys, id, 1)) }
}
const ANN = person('ann', '11111111-1111-4111-8111-111111111111')
const BEN = person('ben', '22222222-2222-4222-8222-222222222222')
const CAT = person('cat', '33333333-3333-4333-8333-333333333333')
const OLD_BEN = person('ben', BEN.id)
const LOST_BEN = person('ben', BEN.id)
const all = [ANN, BEN, CAT]

let cookie = ANN
let mail: Row[] = []
let hold: ((url: string, method: string) => Promise<unknown> | null) | null = null
let failing: ((url: string, method: string) => boolean) | null = null
let posted: Row[] = []
let lookup: ((kid: string) => Response | Promise<Response>) | null = null
let looked: string[] = []

const inList = (row: Row): Row => (row.sealed ? { ...row, sealed: true } : row)

const say = async (id: number, from: typeof ANN, to: typeof ANN, inner: ReturnType<typeof textInner>, notice?: string) => {
  mail.push({ id, from: from.name, to: to.name, text: '', at: Date.now(), sealed: (await sealDm(from.signer, to.pub, inner)).wire, ...(notice ? { notice } : {}) })
  return mail.at(-1)!
}

const PICTURE = { id: '44444444-4444-4444-8444-444444444444', key: 'A'.repeat(43), iv: 'A'.repeat(16), sha256: '0'.repeat(64), mime: 'image/webp' as const, bytes: 10, w: 40, h: 30, token: 'token' }

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://localhost')
  const path = url.pathname
  const method = init.method ?? 'GET'
  const who = cookie
  const rows = mail
  const before = Number(url.searchParams.get('before') ?? Infinity)
  const thread = rows.filter((r) => (r.id as number) < before && !r.gone).slice(-PAGE)
  await hold?.(path + url.search, method)
  if (failing?.(path, method)) return Response.json({ error: 'no' }, { status: 503 })
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me') return Response.json({ id: who.id, name: who.name })
  if (path === '/api/login') return Response.json({ id: who.id, name: who.name })
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: true, groups: true, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'localhost' })
  if (path === '/api/shield/me') return Response.json({ key: who.wire, history: [], logins: 1 })
  const kid = path.match(/^\/api\/shield\/keys\/history\/(.+)$/)?.[1]
  if (kid) looked.push(decodeURIComponent(kid))
  if (kid && lookup) return lookup(decodeURIComponent(kid))
  if (kid) return Response.json(all.find((p) => p.wire.kid === decodeURIComponent(kid))!.wire)
  if (path === '/api/dms') return Response.json([{ id: BEN.id, name: 'ben', avatar: null, verified: true, bio: '', presence: 'online', unread: 0, last: inList(rows.at(-1)!), shield_on: true }])
  if (path === '/api/dm/ben/search') return Response.json({ lines: [] })
  if (path === '/api/dm/ben' && method === 'POST') {
    const body = JSON.parse(String(init.body)) as Row
    posted.push(body)
    const row = { id: 900 + posted.length, from: who.name, to: 'ben', text: '', at: Date.now(), ...body }
    mail = [...mail, row]
    return Response.json(row, { status: 201 })
  }
  if (path === '/api/dm/ben')
    return Response.json({ name: 'ben', friends: true, lines: thread, shield: { on: true, by: 'ann', at: 1 }, keys: { me: who.wire.kid, them: BEN.wire } })
  return Response.json({})
}) as typeof fetch

const PATIENCE = 20_000
const QUIET = 200
let drag = 0
let working = 0
const subtle = crypto.subtle as unknown as Record<string, (...asked: unknown[]) => Promise<unknown>>
for (const name of ['decrypt', 'deriveBits', 'encrypt', 'exportKey', 'generateKey', 'importKey', 'sign', 'unwrapKey', 'wrapKey']) {
  const real = subtle[name]!.bind(crypto.subtle)
  subtle[name] = async (...asked) => {
    working++
    try {
      if (drag && name === 'decrypt') await new Promise((done) => setTimeout(done, drag))
      return await real(...asked)
    } finally {
      working--
    }
  }
}

const settle = async () => {
  const end = Date.now() + PATIENCE
  for (let quiet = 0; quiet < QUIET; quiet = working ? 0 : quiet + 1) {
    assert.ok(Date.now() < end, 'never went quiet')
    await new Promise((done) => setImmediate(done))
  }
}
const until = async (what: () => boolean, why: string | (() => string)) => {
  const end = Date.now() + PATIENCE
  while (!what()) {
    if (Date.now() > end) assert.fail(typeof why === 'string' ? why : why())
    await new Promise((done) => setTimeout(done, 1))
  }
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
  const sealed = await src<typeof import('../src/infra/sealed-urls.ts')>('sealed-urls.ts')
  const chat = await src<typeof import('../src/infra/atoms/chat-atoms.ts')>('atoms/chat-atoms.ts')
  const crypto = await src<typeof import('../src/infra/shield/dm-crypto.ts')>('shield/dm-crypto.ts')
  const events = await src<typeof import('../src/infra/events.ts')>('events.ts')
  const profile = await src<typeof import('../src/infra/atoms/profile-atoms.ts')>('atoms/profile-atoms.ts')
  profile.followLogin()
  const states: string[] = []
  store.sub(state.shieldStateAtom, () => states.push(store.get(state.shieldStateAtom)))
  await auth.loadMe()
  await until(() => store.get(state.shieldStateAtom) !== 'hidden', 'the shield never loaded')
  await dms.loadDms()
  await dms.loadThread('ben')
  await settle()
  const lines = () => store.get(dms.dmThreadsAtom).ben?.lines ?? []
  return {
    auth,
    dms,
    shield,
    sealed,
    chat,
    crypto,
    events,
    store,
    states,
    state: () => store.get(state.shieldStateAtom),
    lines,
    line: (id: number) => lines().find((l) => l.id === id),
    texts: () => lines().map((l) => `${l.lock}:${l.text}`),
    last: () => store.get(dms.dmsAtom).find((d) => d.name === 'ben')?.last,
    hits: () => store.get(dms.dmResultsAtom)?.lines ?? []
  }
}
type Tab = Awaited<ReturnType<typeof open>>

const OPENED = ['ok:hello from ben', 'ok:hi ben', 'ok:look at this', 'ok:']
const LOCKED = ['locked:', 'locked:', 'locked:', 'locked:']
const NEVER = ['hello from ben', 'hi ben', 'look at this', PICTURE.key]
const holds = (tab: Tab) => {
  const said = JSON.stringify([tab.lines(), tab.last(), tab.hits()])
  return NEVER.filter((words) => said.includes(words))
}
const opened = (tab: Tab) => until(() => tab.texts().join() === OPENED.join() && tab.last()?.lock === 'ok', () => `not all open: ${tab.texts().join()} / ${tab.last()?.lock} / ${tab.state()} / ${tab.states.join()}`)
const isLocked = (tab: Tab) => {
  assert.deepEqual(tab.texts(), LOCKED)
  assert.equal(tab.state(), 'locked')
  assert.equal(tab.last()?.lock, 'locked')
  assert.deepEqual(holds(tab), [])
  assert.equal(tab.shield.shieldSigner(), null)
  assert.equal(tab.shield.shieldCacheKey(), null)
}

beforeEach(async () => {
  await settle()
  heard.clear()
  page.clear()
  kept.clear()
  disk = new Map()
  asleep = false
  drag = 0
  hold = null
  failing = null
  cookie = ANN
  mail = []
  posted = []
  lookup = null
  looked = []
  await say(1, BEN, ANN, textInner('hello from ben'))
  await say(2, ANN, BEN, textInner('hi ben', { reply: { id: 1 }, mentions: ['ben'] }))
  await say(3, BEN, ANN, textInner('look at this', { images: [PICTURE], embed: { url: 'https://example.com/', title: 'look at this' } }))
  await say(4, BEN, ANN, controlInner('on'), 'shield_on')
})

after(() => setTimeout(() => process.exit(), 50).unref())

async function unlocked() {
  const tab = await open()
  if (tab.state() === 'locked') assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  await opened(tab)
  return tab
}

test('locking private messages reaches lines already open', async () => {
  await unlocked()
  const one = await unlocked()
  assert.equal(one.line(2)?.reply?.text, 'hello from ben')
  assert.equal(one.line(3)?.images.length, 1)
  assert.equal(one.line(3)?.embed?.title, 'look at this')
  await one.shield.lockShield()
  await settle()
  isLocked(one)
  assert.equal(one.line(2)?.reply, undefined)
  assert.deepEqual(one.line(3)?.images, [])
  for (const key of ['embed', 'sealedMedia', 'sizes', 'mentions']) assert.equal(key in one.line(3)!, false, key)
  assert.ok(one.line(3)?.sealed)
  assert.equal(one.line(4)?.notice, 'shield_on')
})

test('a line locked again looks like one that was never opened', async () => {
  const one = await unlocked()
  await one.shield.lockShield()
  await settle()
  const fresh = await open()
  assert.equal(fresh.state(), 'locked')
  const look = (tab: Tab) => tab.lines().map((l) => JSON.parse(JSON.stringify({ ...l, reply: l.reply ?? undefined, quotes: undefined })) as unknown)
  assert.deepEqual(look(one), look(fresh))
})

test('locking private messages reaches other tabs', async () => {
  const one = await unlocked()
  const two = await unlocked()
  await one.shield.lockShield()
  await settle()
  isLocked(one)
  isLocked(two)
})

for (const [name, wake] of [
  ['shown again', () => page.dispatchEvent(new Event('visibilitychange'))],
  ['restored by the back button', () => heard.dispatchEvent(new Event('pageshow'))]
] as const)
  test(`locking private messages reaches other tabs: ${name}`, async () => {
    const one = await unlocked()
    const two = await unlocked()
    asleep = true
    await one.shield.lockShield()
    await settle()
    assert.deepEqual(two.texts(), OPENED)
    wake()
    await settle()
    isLocked(two)
  })

const seen = (tab: Tab) =>
  tab.lines().map(({ reply, ...line }) => JSON.parse(JSON.stringify({ ...line, reply: reply ? { id: reply.id, from: reply.from, text: reply.text, images: reply.images, gone: reply.gone } : undefined })) as unknown)

test('unlocking again brings back the quote of a line that is not loaded', async () => {
  mail = []
  await say(1, BEN, ANN, textInner('the first word'))
  for (let id = 2; id <= PAGE + 5; id++) await say(id, BEN, ANN, textInner(`word ${id}`, id === PAGE + 5 ? { reply: { id: 1 } } : {}))
  const all = (tab: Tab) => until(() => tab.lines().length >= PAGE && tab.lines().every((l) => l.lock === 'ok'), 'not open')
  const first = await open()
  await first.shield.unlockShield(ANN.phrase)
  await all(first)
  await first.dms.loadOlderDm('ben')
  await all(first)
  await settle()
  const one = await open()
  await all(one)
  assert.equal(one.line(1), undefined)
  assert.equal(one.line(PAGE + 5)?.reply?.text, 'the first word')
  await one.shield.lockShield()
  await settle()
  assert.doesNotMatch(JSON.stringify(one.lines()), /word \d|first word/)
  await one.shield.unlockShield(ANN.phrase)
  await all(one)
  await until(() => one.line(PAGE + 5)?.reply?.text === 'the first word', 'the quote never came back')
})

const plain = (id: number, from: typeof ANN, to: typeof ANN, text: string) => void mail.push({ id, from: from.name, to: to.name, text, at: Date.now() })
const told = (tab: Tab, id: number) => {
  const said: string[] = []
  tab.store.sub(tab.dms.dmThreadsAtom, () => {
    const reply = tab.line(id)?.reply
    const now = reply ? (reply.gone ? 'deleted' : (reply.text ?? 'nothing yet')) : ''
    if (now && said.at(-1) !== now) said.push(now)
  })
  return said
}
const allOpen = (tab: Tab) => until(() => tab.lines().length > 0 && tab.lines().every((l) => !l.sealed || l.lock === 'ok'), () => `not open: ${tab.texts().join()}`)
const LAST = PAGE + 5
const longThread = async (quotes: number, first: () => unknown = () => say(1, BEN, ANN, textInner('the first word'))) => {
  mail = []
  await first()
  for (let id = 2; id < LAST; id++) await say(id, BEN, ANN, textInner(`word ${id}`))
  await say(LAST, ANN, BEN, textInner('the answer', { reply: { id: quotes } }))
}
const firstUnlock = async (watch: number) => {
  const tab = await open()
  assert.equal(tab.state(), 'locked')
  const said = told(tab, watch)
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  return { tab, said }
}

test('the first unlock shows the words a line quotes, and never calls them deleted', async () => {
  const { tab, said } = await firstUnlock(2)
  await opened(tab)
  assert.deepEqual(said, ['hello from ben'])
  assert.equal(tab.line(2)?.reply?.from, 'ben')
})

test('the first unlock shows a quoted voice message as one', async () => {
  mail = []
  await say(1, BEN, ANN, textInner('', { audio: { ...PICTURE, mime: 'audio/webm', duration_ms: 1000, peaks: [] } }))
  await say(2, ANN, BEN, textInner('heard', { reply: { id: 1 } }))
  const { tab } = await firstUnlock(2)
  await allOpen(tab)
  assert.equal(tab.line(2)?.reply?.audio, true)
})

for (const [name, first] of [
  ['private', undefined],
  ['from before private messages', () => plain(1, BEN, ANN, 'the first word')]
] as const)
  test(`a quote of an older message that is not loaded comes in on its own: ${name}`, async () => {
    await longThread(1, first)
    const asked: string[] = []
    const gates: (() => void)[] = []
    hold = (url, method) => (method === 'GET' && url === '/api/dm/ben?before=2' ? new Promise<void>((done) => (asked.push(url), gates.push(done))) : null)
    const { tab, said } = await firstUnlock(LAST)
    await allOpen(tab)
    await until(() => asked.length === 1, 'never asked')
    assert.equal(tab.line(LAST)?.text, 'the answer')
    assert.deepEqual(tab.line(LAST)?.reply, { id: 1, waiting: true })
    gates.forEach((go) => go())
    await until(() => tab.line(LAST)?.reply?.text === 'the first word', 'the quote never came')
    assert.deepEqual(said, ['nothing yet', 'the first word'])
    assert.equal(tab.line(LAST)?.reply?.from, 'ben')
    assert.equal(tab.line(1), undefined)
    assert.equal(asked.length, 1)
  })

test('one older page answers every quote it holds', async () => {
  mail = []
  for (let id = 1; id <= PAGE + 1; id++) await say(id, BEN, ANN, textInner(`word ${id}`))
  for (let id = PAGE + 2; id <= PAGE * 2; id++) await say(id, ANN, BEN, textInner('answer', { reply: { id: PAGE * 2 - id + 1 } }))
  const asked: string[] = []
  hold = (url) => (url.startsWith('/api/dm/ben?before=') ? (asked.push(url), null) : null)
  const { tab } = await firstUnlock(PAGE + 2)
  await allOpen(tab)
  await until(() => tab.lines().every((l) => !l.reply || !!l.reply.text), 'not every quote came')
  assert.ok(tab.lines().every((l) => !l.reply || l.reply.text === `word ${l.reply.id}`))
  assert.equal(asked.length, 1)
})

test('a quoted message that really was deleted says so', async () => {
  mail = mail.filter((l) => l.id !== 1)
  mail.unshift({ ...(await say(9, BEN, ANN, textInner('older'))), id: 0 })
  mail = mail.filter((l) => l.id !== 9)
  let asked = 0
  hold = (url) => (url.startsWith('/api/dm/ben?before=') ? (asked++, null) : null)
  const { tab, said } = await firstUnlock(2)
  await allOpen(tab)
  assert.deepEqual(said, ['deleted'])
  assert.equal(asked, 0)
  kept.clear()
  disk = new Map()
  await longThread(1, () => say(0, BEN, ANN, textInner('older')))
  const far = await firstUnlock(LAST)
  await until(() => !!far.tab.line(LAST)?.reply?.gone, 'never said deleted')
})

test('a quoted message deleted while it is being asked for says so', async () => {
  await longThread(1)
  const gates: (() => void)[] = []
  hold = (url) => (url === '/api/dm/ben?before=2' ? new Promise<void>((done) => gates.push(done)) : null)
  const { tab } = await firstUnlock(LAST)
  await allOpen(tab)
  await until(() => gates.length === 1, 'never asked')
  await tab.dms.deleteDm('ben', { id: 1, from: 'ben', text: '', at: 1, images: [] })
  gates.forEach((go) => go())
  await until(() => !!tab.line(LAST)?.reply?.gone, 'never said deleted')
  await settle()
  assert.deepEqual(tab.line(LAST)?.reply, { id: 1, gone: true })
  assert.equal([...disk.get('cache')!.keys()].some((key) => /:0*1$/.test(key)), false)
})

test('a quoted message that cannot be opened is not called deleted', async () => {
  mail[0] = { ...mail[0]!, sealed: { ...(mail[0]!.sealed as Row), ct: 'AAAA' } }
  const { tab, said } = await firstUnlock(2)
  await until(() => tab.line(1)?.lock === 'bad' && tab.line(2)?.lock === 'ok', 'not read')
  assert.deepEqual(tab.line(2)?.reply, { id: 1, from: 'ben' })
  assert.equal(said.includes('deleted'), false)
})

test('a quote that cannot be asked for is not called deleted, and comes with the next line', async () => {
  await longThread(1)
  let down = true
  const real = globalThis.fetch
  globalThis.fetch = ((url: string, init?: RequestInit) => (down && String(url).endsWith('/api/dm/ben?before=2') ? Promise.reject(new TypeError('offline')) : real(url, init))) as typeof fetch
  try {
    const { tab, said } = await firstUnlock(LAST)
    await allOpen(tab)
    await settle()
    assert.deepEqual(tab.line(LAST)?.reply, { id: 1, waiting: true })
    down = false
    tab.dms.append('ben', tab.dms.lineOf((await say(LAST + 1, BEN, ANN, textInner('later'))) as never))
    await tab.crypto.openThread('ben')
    await until(() => tab.line(LAST)?.reply?.text === 'the first word', 'the quote never came')
    assert.equal(said.includes('deleted'), false)
  } finally {
    globalThis.fetch = real
  }
})

const reads = { thread: 0, older: 0 }
const countReads = () => {
  Object.assign(reads, { thread: 0, older: 0 })
  hold = (url, method) => {
    if (method === 'GET' && url === '/api/dm/ben') reads.thread++
    if (method === 'GET' && url.startsWith('/api/dm/ben?before=')) reads.older++
    return null
  }
}
const olderFails = () => {
  const real = globalThis.fetch
  let down = true
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const answer = await real(url, init)
    if (down && String(url).includes('/api/dm/ben?before=')) throw new TypeError('offline')
    return answer
  }) as typeof fetch
  return { mend: () => (down = false), restore: () => (globalThis.fetch = real) }
}
const connect = async (tab: Tab) => {
  await until(() => reads.older === 1, 'the older page was not asked for')
  await settle()
  tab.events.startEvents()
  await until(() => tab.store.get(tab.events.eventsPhaseAtom) === 'open', 'never connected')
  tab.dms.selectDm('ben')
  await until(() => reads.thread === 2 && reads.older === 2, 'the first connection did not check the chat')
  await settle()
}
const reconnect = async (tab: Tab) => {
  const links = sockets.length
  const asked = reads.thread
  sockets.at(-1)!.close()
  await until(() => sockets.length > links && reads.thread > asked, 'the thread was not read again')
  assert.equal(reads.thread, asked + 1, 'the thread was not read again once')
  await until(() => tab.store.get(tab.dms.dmThreadsAtom).ben?.loaded === true, 'the thread never came')
  await settle()
}

test('a quote whose older page failed comes when the connection returns, without a new line', async () => {
  await longThread(1)
  countReads()
  const older = olderFails()
  try {
    const { tab, said } = await firstUnlock(LAST)
    await allOpen(tab)
    await connect(tab)
    assert.deepEqual(tab.line(LAST)?.reply, { id: 1, waiting: true })
    assert.equal(reads.older, 2)
    const ids = tab.lines().map((l) => l.id)
    older.mend()
    await reconnect(tab)
    await until(() => tab.line(LAST)?.reply?.text === 'the first word', 'the quote never came')
    assert.equal(reads.older, 3)
    assert.deepEqual(tab.lines().map((l) => l.id), ids)
    assert.deepEqual(said, ['nothing yet', 'the first word'])
    await reconnect(tab)
    assert.equal(reads.older, 3)
  } finally {
    older.restore()
  }
})

for (const [name, ms] of [
  ['lines open at once', 0],
  ['lines open slowly', 5]
] as const)
  test(`an older page that keeps failing is asked for once per reconnect, whatever number of quotes wait for it: ${name}`, async () => {
    drag = ms
    await longThread(1)
    await say(LAST + 1, ANN, BEN, textInner('another answer', { reply: { id: 2 } }))
    await say(LAST + 2, ANN, BEN, textInner('one more', { reply: { id: 3 } }))
    countReads()
    const older = olderFails()
    try {
      const { tab } = await firstUnlock(LAST)
      await allOpen(tab)
      await connect(tab)
      assert.equal(reads.older, 2)
      for (const times of [3, 4, 5]) {
        await reconnect(tab)
        assert.equal(reads.older, times)
        assert.deepEqual([LAST, LAST + 1, LAST + 2].map((id) => tab.line(id)?.reply?.waiting), [true, true, true])
      }
      older.mend()
      await reconnect(tab)
      const quotes = () => [LAST, LAST + 1, LAST + 2].map((id) => tab.line(id)?.reply?.text)
      await until(() => quotes().every(Boolean), 'not every quote came')
      assert.deepEqual(quotes(), ['the first word', 'word 2', 'word 3'])
      assert.equal(reads.older, 6)
    } finally {
      older.restore()
    }
  })

test('a quote whose older page failed is not asked for while locked, and comes with the unlock', async () => {
  await longThread(1)
  countReads()
  const older = olderFails()
  try {
    const { tab } = await firstUnlock(LAST)
    await allOpen(tab)
    await connect(tab)
    assert.equal(reads.older, 2)
    older.mend()
    await tab.shield.lockShield()
    await reconnect(tab)
    assert.equal(reads.older, 2)
    assert.ok(tab.lines().every((l) => l.lock === 'locked' && !l.reply))
    await tab.shield.unlockShield(ANN.phrase)
    await until(() => tab.line(LAST)?.reply?.text === 'the first word', 'never came with the unlock')
    assert.equal(reads.older, 3)
  } finally {
    older.restore()
  }
})

test('a quote whose older page failed is not asked for by another account', async () => {
  await longThread(1)
  countReads()
  const older = olderFails()
  try {
    const { tab } = await firstUnlock(LAST)
    tab.store.sub(tab.auth.meAtom, tab.dms.closeAllDms)
    await allOpen(tab)
    await connect(tab)
    assert.deepEqual(tab.line(LAST)?.reply, { id: 1, waiting: true })
    assert.equal(reads.older, 2)
    older.mend()
    await tab.auth.logout()
    cookie = CAT
    await tab.auth.login('cat', 'password')
    await until(() => tab.store.get(tab.auth.myIdAtom) === CAT.id, 'cat never came in')
    assert.equal(await tab.shield.unlockShield(CAT.phrase), 'ok')
    await tab.dms.loadDms()
    tab.dms.selectDm('ben')
    await settle()
    await reconnect(tab)
    assert.equal(reads.older, 2)
    assert.equal(JSON.stringify([tab.lines(), tab.last()]).includes('the first word'), false)
  } finally {
    older.restore()
  }
})

test('a quote still being asked for stays closed after a lock, and never reaches another account', async () => {
  await longThread(1)
  const gates: (() => void)[] = []
  hold = (url) => (url === '/api/dm/ben?before=2' ? new Promise<void>((done) => gates.push(done)) : null)
  const { tab } = await firstUnlock(LAST)
  await allOpen(tab)
  await until(() => gates.length === 1, 'never asked')
  await tab.shield.lockShield()
  gates.forEach((go) => go())
  await settle()
  assert.equal(JSON.stringify(tab.lines()).includes('the first word'), false)
  hold = null
  await tab.shield.unlockShield(ANN.phrase)
  await until(() => tab.line(LAST)?.reply?.text === 'the first word', 'never came back')
  await tab.shield.lockShield()
  gates.length = 0
  hold = (url) => (url === '/api/dm/ben?before=2' ? new Promise<void>((done) => gates.push(done)) : null)
  await tab.shield.unlockShield(ANN.phrase)
  await until(() => gates.length === 1, 'never asked again')
  await tab.auth.logout()
  cookie = CAT
  await tab.auth.login('cat', 'password')
  await until(() => tab.store.get(tab.auth.myIdAtom) === CAT.id, 'cat never came in')
  gates.forEach((go) => go())
  await settle()
  assert.equal(JSON.stringify([tab.lines(), tab.last()]).includes('the first word'), false)
})

test('unlocking again opens every line in every tab that was open', async () => {
  await unlocked()
  const one = await unlocked()
  const two = await unlocked()
  assert.equal(two.line(2)?.reply?.text, 'hello from ben')
  const was = [one, two].map(seen)
  await one.shield.lockShield()
  await settle()
  isLocked(two)
  assert.equal(await one.shield.unlockShield(ANN.phrase), 'ok')
  await opened(one)
  await opened(two)
  assert.deepEqual([one, two].map(seen), was)
  await two.shield.lockShield()
  await settle()
  isLocked(one)
  isLocked(two)
  assert.equal(await two.shield.unlockShield(ANN.phrase), 'ok')
  await opened(one)
  await opened(two)
})

test('unlocking opens a tab that was loaded while the chats were locked', async () => {
  const one = await unlocked()
  await one.shield.lockShield()
  await settle()
  const two = await open()
  isLocked(two)
  two.states.length = 0
  assert.equal(await one.shield.unlockShield(ANN.phrase), 'ok')
  await opened(one)
  await opened(two)
  assert.deepEqual(two.states, ['ready'])
})

test('the first unlock opens every tab that waits for it', async () => {
  const one = await open()
  const two = await open()
  assert.deepEqual([one.state(), two.state()], ['locked', 'locked'])
  assert.equal(await one.shield.unlockShield(ANN.phrase), 'ok')
  await opened(one)
  await opened(two)
})

test('a tab that slept through a lock and an unlock never closes', async () => {
  const one = await unlocked()
  const two = await unlocked()
  two.states.length = 0
  asleep = true
  await one.shield.lockShield()
  assert.equal(await one.shield.unlockShield(ANN.phrase), 'ok')
  await opened(one)
  asleep = false
  page.dispatchEvent(new Event('visibilitychange'))
  await settle()
  assert.deepEqual(two.texts(), OPENED)
  assert.deepEqual(two.states, [])
})

test('nothing written for the other tabs says more than locked or open', async () => {
  const one = await unlocked()
  await one.shield.lockShield()
  assert.match(kept.get(MARK) ?? '', /^locked \d+\.[a-z0-9]+$/)
  await one.shield.unlockShield(ANN.phrase)
  await opened(one)
  await until(() => /^open \d+\.[a-z0-9]+$/.test(kept.get(MARK) ?? ''), String(kept.get(MARK)))
  assert.deepEqual([...kept.keys()].filter((key) => key.startsWith('shield')), [MARK])
})

test('a line that comes after the lock stays locked in both tabs', async () => {
  const one = await unlocked()
  const two = await unlocked()
  await one.shield.lockShield()
  await settle()
  const row = await say(5, BEN, ANN, textInner('later'))
  for (const tab of [one, two]) {
    tab.dms.append('ben', tab.dms.lineOf(row as never))
    await tab.crypto.openThread('ben')
    assert.equal(tab.line(5)?.lock, 'locked')
    assert.equal(tab.line(5)?.text, '')
  }
})

test('a line being opened when the lock comes stays locked, and opens with the next unlock', async () => {
  const one = await unlocked()
  const row = await say(5, BEN, ANN, textInner('halfway'))
  one.dms.append('ben', one.dms.lineOf(row as never))
  const opening = one.crypto.openThread('ben')
  const lastOpening = one.crypto.openLast('ben', one.dms.lineOf(row as never))
  const locking = one.shield.lockShield()
  await Promise.all([opening, lastOpening, locking])
  await settle()
  assert.deepEqual([one.line(5)?.lock, one.line(5)?.text], ['locked', ''])
  assert.deepEqual(holds(one), [])
  await one.shield.unlockShield(ANN.phrase)
  await until(() => one.line(5)?.text === 'halfway', 'never opened again')
})

const newestSaid = (tab: Tab) => {
  const said = (line: { text: string; lock?: string } | undefined) => `${line?.lock}:${line?.text}`
  return { list: said(tab.last()), chat: said(tab.lines().at(-1)) }
}
const bothSay = (tab: Tab, words: string) => assert.deepEqual(newestSaid(tab), { list: words, chat: words })

test('the list and the chat say the same about the newest line', async () => {
  await unlocked()
  await say(5, BEN, ANN, textInner('newest'))
  const one = await open()
  await until(() => one.last()?.text === 'newest', 'never opened')
  bothSay(one, 'ok:newest')
  for (let round = 0; round < 2; round++) {
    await one.shield.lockShield()
    await settle()
    bothSay(one, 'locked:')
    assert.equal(JSON.stringify(one.store.get(one.dms.dmsAtom)).includes('newest'), false)
    assert.equal(await one.shield.unlockShield(ANN.phrase), 'ok')
    await until(() => one.last()?.text === 'newest' && one.lines().at(-1)?.text === 'newest', 'never opened again')
    bothSay(one, 'ok:newest')
  }
})

for (const [name, work] of [
  ['the chat is still opening', (tab: Tab) => tab.crypto.openThread('ben')],
  ['the list is still opening', (tab: Tab) => tab.crypto.openLast('ben', tab.line(5)!)]
] as const)
  test(`the list and the chat say the same about the newest line: ${name}`, async () => {
    await unlocked()
    await say(5, BEN, ANN, textInner('newest'))
    const row = mail.at(-1)!
    for (let turns = 0; turns < 40; turns += 3) {
      mail = mail.filter((line) => line.id !== 5)
      const one = await open()
      await until(() => one.lines().every((l) => l.lock === 'ok'), 'not open')
      mail = [...mail, row]
      one.dms.append('ben', one.dms.lineOf(row as never))
      await one.dms.loadDms()
      assert.equal(one.last()?.id, 5)
      const going = work(one)
      for (let turn = 0; turn < turns; turn++) await new Promise((done) => setImmediate(done))
      await Promise.all([going, one.shield.lockShield()])
      await settle()
      assert.equal(JSON.stringify([one.store.get(one.dms.dmsAtom), one.lines()]).includes('newest'), false, `after ${turns} turns`)
      assert.equal(await one.shield.unlockShield(ANN.phrase), 'ok')
      await until(() => one.lines().at(-1)?.text === 'newest', 'never opened again')
      await settle()
    }
  })

test('the list says nothing of its own about a chat that was not opened', async () => {
  await unlocked()
  await say(5, BEN, ANN, textInner('newest'))
  const one = await open()
  await until(() => one.last()?.text === 'newest', 'never opened')
  await one.dms.loadDms()
  const asked = one.last()
  assert.deepEqual([asked?.text, asked?.sealed, asked?.lock], ['', undefined, undefined])
  await one.shield.lockShield()
  await settle()
  assert.deepEqual(one.last(), asked)
  const two = await open()
  assert.equal(two.state(), 'locked')
  assert.deepEqual([two.last()?.text, two.last()?.sealed], ['', undefined])
})

test('a message on its way when the lock comes is sent once and shown locked', async () => {
  const one = await unlocked()
  let go = () => undefined as void
  hold = (url, method) => (method === 'POST' && url === '/api/dm/ben' ? new Promise<void>((done) => (go = done)) : null)
  const sending = one.dms.sendDm('ben', 'on its way')
  await until(() => String(go) !== String(() => undefined as void), 'never sent')
  await one.shield.lockShield()
  hold = null
  go()
  assert.equal(await sending, null)
  assert.equal(posted.length, 1)
  assert.ok(posted[0]?.sealed)
  assert.equal(JSON.stringify(posted).includes('on its way'), false)
  assert.deepEqual([one.line(901)?.lock, one.line(901)?.text], ['locked', ''])
  await one.shield.unlockShield(ANN.phrase)
  await until(() => one.line(901)?.text === 'on its way', 'never opened again')
})

test('search hits lock and open again, also those from older pages', async () => {
  mail = []
  for (let id = 1; id <= PAGE + 5; id++) await say(id, BEN, ANN, textInner(`word ${id}`))
  const one = await open()
  await one.shield.unlockShield(ANN.phrase)
  await until(() => one.lines().every((l) => l.lock === 'ok'), 'not open')
  one.store.set(one.dms.dmActiveAtom, 'ben')
  one.store.set(one.dms.dmOpenAtom, true)
  await one.dms.loadOlderDm('ben')
  await until(() => one.lines().length === PAGE + 5 && one.lines().every((l) => l.lock === 'ok'), 'older not open')
  one.dms.patchThread('ben', { lines: one.lines().slice(5), start: false })
  await one.dms.searchDm('ben', 'word')
  const was = JSON.stringify(one.hits())
  assert.equal(one.hits().length, PAGE)
  assert.equal(one.hits().some((l) => l.id === PAGE + 5 && l.text === `word ${PAGE + 5}`), true)
  one.dms.patchThread('ben', { lines: one.lines().slice(10) })
  await one.shield.lockShield()
  await settle()
  assert.ok(one.hits().every((l) => l.lock === 'locked' && l.text === ''))
  await one.shield.unlockShield(ANN.phrase)
  await until(() => one.hits().every((l) => l.lock === 'ok'), 'hits never opened again')
  assert.deepEqual(JSON.parse(JSON.stringify(one.hits())), JSON.parse(was))
})

test('a search still running when the lock comes brings back nothing open', async () => {
  const one = await unlocked()
  let go = () => undefined as void
  let asked = false
  hold = (url) => (url.startsWith('/api/dm/ben/search') ? new Promise<void>((done) => ((asked = true), (go = done))) : null)
  const searching = one.dms.searchDm('ben', 'hello')
  await until(() => asked, 'never asked')
  await settle()
  await one.shield.lockShield()
  go()
  await searching
  assert.deepEqual(one.hits().map((l) => `${l.lock}:${l.text}`), ['locked:'])
})

for (const [name, path, act] of [
  ['delete', '/api/dm/ben/delete', (tab: Tab) => tab.dms.deleteDm('ben', tab.line(1)!)],
  ['hidden preview', '/api/dm/ben/embed/hide', async (tab: Tab) => tab.dms.hideDmEmbed('ben', tab.line(3)!)]
] as const)
  test(`a ${name} that fails after the lock puts back a locked line`, async () => {
    const one = await unlocked()
    const gates: (() => void)[] = []
    failing = (url) => url === path
    hold = (url) => (url === path ? new Promise<void>((done) => gates.push(done)) : null)
    const acting = act(one)
    await until(() => gates.length === 1, 'never asked')
    await one.shield.lockShield()
    gates.forEach((go) => go())
    await acting
    await settle()
    isLocked(one)
    await one.shield.unlockShield(ANN.phrase)
    await opened(one)
    assert.equal(one.line(3)?.embed?.title, 'look at this')
  })

test('opened pictures are let go of', async () => {
  const one = await unlocked()
  const urls = [URL.createObjectURL(new Blob(['a'])), URL.createObjectURL(new Blob(['b']))]
  await one.sealed.holdSealed('shown', async () => ({ state: 'ok', url: urls[0]!, sensitive: false }))
  await one.sealed.holdSealed('left', async () => ({ state: 'ok', url: urls[1]!, sensitive: false }))
  one.sealed.dropSealed('left')
  let late: (got: { state: 'ok'; url: string; sensitive: boolean }) => void = () => undefined
  const loading = one.sealed.holdSealed('late', () => new Promise((done) => (late = done)))
  await settle()
  const gone: string[] = []
  const revoke = URL.revokeObjectURL
  URL.revokeObjectURL = (url) => void gone.push(url)
  try {
    await one.shield.lockShield()
    late({ state: 'ok', url: 'blob:late', sensitive: false })
    await loading
  } finally {
    URL.revokeObjectURL = revoke
  }
  assert.deepEqual(gone, [...urls, 'blob:late'])
  assert.deepEqual(['shown', 'left', 'late'].map(one.sealed.sealedUrl), [null, null, null])
  await one.sealed.holdSealed('shown', async () => ({ state: 'ok', url: 'blob:again', sensitive: false }))
  assert.equal(one.sealed.sealedUrl('shown'), 'blob:again')
})

test('locking private messages reaches lines already open in a group, in every channel', async () => {
  const one = await unlocked()
  const room = one.chat.serverChat('fish')
  const line = (id: string, channel: string, more: Row = {}) =>
    ({ id, from: 'ben', fromId: BEN.id, verified: true, groups: [], avatar: null, at: 1, text: `in ${channel}`, images: ['p'], channel, sealed: { v: 1 }, lock: 'ok', reply: { id: 's1', from: 'ben', text: 'quoted' }, embed: { url: 'https://example.com/' }, ...more }) as never
  room.showChannel('one')
  room.addSealed('one', line('s1', 'one'))
  room.addSealed('two', line('s2', 'two'))
  room.addSealed('one', line('s3', 'one', { sealed: undefined, lock: undefined, text: 'plain', embed: null }))
  room.setReply(one.store.get(room.linesAtom)[0]!)
  assert.equal(one.store.get(room.replyAtom)?.text, '')
  await one.shield.lockShield()
  const shown = () => one.store.get(room.linesAtom).map((l) => `${l.lock}:${l.text}:${l.images.length}:${l.reply?.text}:${l.embed?.url}`)
  assert.deepEqual(shown(), ['locked::0:undefined:undefined', 'undefined:plain:1:quoted:undefined'])
  room.showChannel('two')
  assert.deepEqual(shown(), ['locked::0:undefined:undefined'])
})

test('another account never opens from this one: signing out and in while locked', async () => {
  const one = await unlocked()
  const two = await unlocked()
  await one.shield.lockShield()
  await settle()
  await one.auth.logout()
  cookie = CAT
  await one.auth.login('cat', 'password')
  await until(() => one.store.get(one.auth.myIdAtom) === CAT.id && one.state() === 'locked', 'cat never came in')
  assert.equal(await one.shield.unlockShield(CAT.phrase), 'ok')
  await settle()
  for (const tab of [one, two]) {
    assert.deepEqual(holds(tab), [])
    const signer = tab.shield.shieldSigner()
    assert.ok(signer === null || signer.userId === CAT.id)
    assert.ok(signer === null || tab.store.get(tab.auth.myIdAtom) === CAT.id)
  }
  assert.equal((disk.get('self')!.get('self') as { accountId: string }).accountId, CAT.id)
})

for (const [name, slow] of [
  ['still asked for', true],
  ['cannot be asked for', false]
] as const)
  test(`another account never opens from this one: the name is ${name}`, async () => {
    const one = await unlocked()
    const two = await unlocked()
    await one.shield.lockShield()
    await settle()
    isLocked(two)
    const gates: (() => void)[] = []
    if (slow) hold = (url) => (url === '/api/me' ? new Promise<void>((done) => gates.push(done)) : null)
    else failing = (url) => url === '/api/me'
    cookie = CAT
    disk.get('self')!.set('self', { accountId: CAT.id, kid: CAT.pub.kid })
    kept.set(MARK, 'open 1.other')
    heard.dispatchEvent(new Event('storage'))
    await settle()
    isLocked(two)
    assert.equal((disk.get('self')!.get('self') as { accountId: string }).accountId, CAT.id)
    hold = null
    gates.forEach((go) => go())
  })

test('a tab that opens while another locks ends up locked', async () => {
  const one = await unlocked()
  const gates: (() => void)[] = []
  let gated = false
  hold = (url) => (!gated && url === '/api/shield/me' ? ((gated = true), new Promise<void>((done) => gates.push(done))) : null)
  const opening = open()
  await until(() => gates.length === 1, 'never asked')
  await one.shield.lockShield()
  gates.forEach((go) => go())
  const two = await opening
  isLocked(two)
  await one.shield.unlockShield(ANN.phrase)
  await opened(two)
})

test('keys that cannot be read leave the other tab locked', async () => {
  const one = await unlocked()
  const two = await unlocked()
  await one.shield.lockShield()
  await settle()
  kept.set(MARK, 'open 1.other')
  heard.dispatchEvent(new Event('storage'))
  await settle()
  isLocked(two)
})

test('the box keeps the words not sent yet', async () => {
  const { opened: read } = { opened: await openDm(mail[0]!.sealed, { me: ANN.signer, thread: [ANN.id, BEN.id], rowFrom: BEN.id, senderKey: async () => BEN.pub }) }
  assert.equal(read.state, 'ok')
  const one = await unlocked()
  const room = one.chat.serverChat('fish')
  room.setDraft('not sent yet')
  one.dms.dmAttach('ben').addPictures([new File(['x'], 'x.png')])
  const kept = one.dms.dmAttach('ben').pictures().length
  await one.shield.lockShield()
  assert.equal(one.store.get(room.draftAtom), 'not sent yet')
  assert.equal(one.dms.dmAttach('ben').pictures().length, kept)
})

const OLD_WORDS = ['old one', 'old two', 'old three']
const oldKeyChat = async () => {
  mail = []
  for (const [i, words] of OLD_WORDS.entries()) await say(i + 1, OLD_BEN, ANN, textInner(words))
}
const answers = () => Response.json(OLD_BEN.wire)
const refuses = (status: number) => () => Response.json({ error: 'no' }, { status })
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const lostOnce = (lost: () => Response | Promise<Response>) => () => (looked.length === 1 ? lost() : answers())
const oldOpen = (tab: Tab) => until(() => tab.texts().join() === OLD_WORDS.map((words) => `ok:${words}`).join(), () => `not all open: ${tab.texts().join()}`)
const waitsForKey = async (tab: Tab) => {
  await until(() => looked.length > 0, 'the key was never asked for')
  await settle()
  assert.deepEqual(tab.texts(), OLD_WORDS.map(() => 'pending:'))
}
const unlockedOld = async () => {
  const tab = await open()
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  return tab
}

for (const [name, lost] of [
  ['500', refuses(500)],
  ['429', refuses(429)],
  ['a cut line', () => Promise.reject(new TypeError('offline'))]
] as const)
  test(`a key lookup that got no answer is asked again and every line opens: ${name}`, async () => {
    await oldKeyChat()
    lookup = lostOnce(lost)
    const tab = await unlockedOld()
    const locks = new Set<string | undefined>()
    tab.store.sub(tab.dms.dmThreadsAtom, () => tab.lines().forEach((l) => locks.add(l.lock)))
    await oldOpen(tab)
    assert.equal(looked.length, 2)
    assert.equal(locks.has('bad'), false)
    await wait(700)
    assert.equal(looked.length, 2)
  })

test('many lines of one key make one lookup per try, further and further apart', async () => {
  await oldKeyChat()
  const at: number[] = []
  lookup = () => {
    at.push(Date.now())
    return at.length < 4 ? refuses(503)() : answers()
  }
  const tab = await unlockedOld()
  await waitsForKey(tab)
  tab.dms.append('ben', tab.dms.lineOf((await say(4, OLD_BEN, ANN, textInner('old four'))) as never))
  await tab.crypto.openThread('ben')
  await until(() => tab.lines().length === 4 && tab.lines().every((l) => l.lock === 'ok'), 'not open')
  assert.equal(looked.length, 4)
  const gaps = at.slice(1).map((ms, i) => ms - at[i]!)
  assert.ok(gaps[0]! >= 240 && gaps[1]! >= 490 && gaps[2]! >= 990, gaps.join())
})

test('two keys without an answer are each asked again', async () => {
  mail = []
  await say(1, OLD_BEN, ANN, textInner('old one'))
  await say(2, LOST_BEN, ANN, textInner('lost one'))
  const tries = new Map<string, number>()
  lookup = (kid) => {
    tries.set(kid, (tries.get(kid) ?? 0) + 1)
    if (tries.get(kid)! < (kid === OLD_BEN.wire.kid ? 2 : 3)) return refuses(500)()
    return Response.json(kid === OLD_BEN.wire.kid ? OLD_BEN.wire : LOST_BEN.wire)
  }
  const tab = await unlockedOld()
  await until(() => tab.texts().join() === 'ok:old one,ok:lost one', () => tab.texts().join())
  assert.deepEqual([...tries.values()].sort(), [2, 3])
})

test('the last line in the list opens after a lost key lookup', async () => {
  const tab = await unlocked()
  tab.store.set(tab.dms.dmThreadsAtom, {})
  await say(5, OLD_BEN, ANN, textInner('old last'))
  const line = tab.dms.lineOf(mail.at(-1) as never)
  tab.store.set(tab.dms.dmsAtom, tab.store.get(tab.dms.dmsAtom).map((d) => ({ ...d, last: line })))
  lookup = lostOnce(refuses(500))
  await tab.crypto.openLast('ben', line)
  assert.equal(tab.last()?.lock, 'pending')
  await until(() => tab.last()?.text === 'old last', () => `not open: ${tab.last()?.lock}`)
  assert.equal(looked.length, 2)
})

for (const [name, loaded] of [
  ['loaded', true],
  ['not loaded', false]
] as const)
  test(`the quote of a ${name} line comes after a lost key lookup`, async () => {
    const answerId = loaded ? 2 : LAST
    if (loaded) {
      mail = []
      await say(1, OLD_BEN, ANN, textInner('the first word'))
      await say(2, ANN, BEN, textInner('the answer', { reply: { id: 1 } }))
    } else await longThread(1, () => say(1, OLD_BEN, ANN, textInner('the first word')))
    lookup = lostOnce(refuses(500))
    const tab = await unlockedOld()
    const said = told(tab, answerId)
    await until(() => tab.line(answerId)?.reply?.text === 'the first word', () => `no quote: ${JSON.stringify(tab.line(answerId)?.reply)}`)
    assert.deepEqual(said, ['nothing yet', 'the first word'])
    assert.deepEqual(tab.line(answerId)?.reply?.waiting, undefined)
    assert.equal(looked.length, 2)
  })

test('a search hit from an older page opens after a lost key lookup', async () => {
  await oldKeyChat()
  lookup = answers
  const tab = await unlockedOld()
  await oldOpen(tab)
  tab.store.set(tab.dms.dmActiveAtom, 'ben')
  tab.store.set(tab.dms.dmOpenAtom, true)
  await tab.dms.searchDm('ben', 'old')
  assert.equal(tab.hits().length, 3)
  tab.dms.patchThread('ben', { lines: [] })
  await tab.shield.lockShield()
  await settle()
  const kid = OLD_BEN.wire.kid
  tab.crypto.forgetKeys()
  looked = []
  lookup = (asked) => (asked === kid && looked.length === 1 ? refuses(500)() : answers())
  await tab.shield.unlockShield(ANN.phrase)
  await until(() => looked.length === 1, 'never asked')
  await settle()
  assert.equal(tab.hits().some((l) => l.lock === 'bad'), false)
  await until(() => tab.hits().every((l) => l.lock === 'ok'), () => tab.hits().map((l) => l.lock).join())
  assert.equal(looked.length, 2)
})

test('a line waiting for a key opens at once when the chat brings that key', async () => {
  await oldKeyChat()
  lookup = refuses(500)
  const tab = await unlockedOld()
  await waitsForKey(tab)
  lookup = () => new Promise(() => undefined)
  tab.dms.patchThread('ben', { keys: { me: ANN.wire.kid, them: OLD_BEN.wire } })
  await tab.crypto.openThread('ben')
  assert.deepEqual(tab.texts(), OLD_WORDS.map((words) => `ok:${words}`))
})

for (const [name, final] of [
  ['no such key', refuses(404)],
  ['a key that does not check out', () => Response.json({ ...OLD_BEN.wire, ed25519: BEN.wire.ed25519 })],
  ['the key of another person', () => Response.json(CAT.wire)]
] as const)
  test(`an answered lookup is final and not asked in a loop: ${name}`, async () => {
    await oldKeyChat()
    lookup = final
    const tab = await unlockedOld()
    await until(() => tab.texts().every((words) => words === 'bad:'), () => tab.texts().join())
    await settle()
    const asked = looked.length
    assert.ok(asked <= OLD_WORDS.length)
    heard.dispatchEvent(new Event('online'))
    await wait(700)
    assert.equal(looked.length, asked)
    assert.deepEqual(tab.texts(), OLD_WORDS.map(() => 'bad:'))
  })

test('a lookup asked again and then answered with no such key ends as not verified', async () => {
  await oldKeyChat()
  lookup = () => (looked.length === 1 ? refuses(500)() : refuses(404)())
  const tab = await unlockedOld()
  await until(() => tab.texts().every((words) => words === 'bad:'), () => tab.texts().join())
  const asked = looked.length
  await wait(700)
  assert.equal(looked.length, asked)
})

for (const [name, leave] of [
  ['a lock', (tab: Tab) => tab.shield.lockShield()],
  ['a log out', async (tab: Tab) => {
    await tab.auth.logout()
    tab.dms.closeAllDms()
  }],
  ['another account', async (tab: Tab) => {
    await tab.auth.logout()
    tab.dms.closeAllDms()
    cookie = CAT
    await tab.auth.login('cat', 'password')
    await until(() => tab.store.get(tab.auth.myIdAtom) === CAT.id && tab.state() === 'locked', 'cat never came in')
    assert.equal(await tab.shield.unlockShield(CAT.phrase), 'ok')
  }],
  ['the chat going away', async (tab: Tab) => {
    tab.dms.removeDm('ben')
    tab.store.set(tab.dms.dmThreadsAtom, {})
  }]
] as const)
  test(`the next try is dropped by ${name}`, async () => {
    await oldKeyChat()
    lookup = refuses(500)
    const tab = await unlockedOld()
    await until(() => looked.length === 2, 'never asked again')
    await settle()
    const asked = looked.length
    await leave(tab)
    heard.dispatchEvent(new Event('online'))
    await wait(1200)
    assert.equal(looked.length, asked)
  })

test('a lookup lost before a lock is asked again with the next unlock', async () => {
  await oldKeyChat()
  lookup = refuses(500)
  const tab = await unlockedOld()
  await waitsForKey(tab)
  await tab.shield.lockShield()
  await settle()
  assert.deepEqual(tab.texts(), OLD_WORDS.map(() => 'locked:'))
  lookup = answers
  await tab.shield.unlockShield(ANN.phrase)
  await oldOpen(tab)
})

test('a lookup that fails after a lock starts no new try', async () => {
  await oldKeyChat()
  let fail = () => undefined as void
  lookup = () => new Promise((done) => (fail = () => done(refuses(500)())))
  const tab = await unlockedOld()
  await until(() => looked.length === 1, 'never asked')
  await tab.shield.lockShield()
  fail()
  await wait(700)
  assert.equal(looked.length, 1)
  assert.deepEqual(tab.texts(), OLD_WORDS.map(() => 'locked:'))
})

test('a hidden page asks for the key when it is shown again', async () => {
  await oldKeyChat()
  lookup = refuses(500)
  const tab = await unlockedOld()
  await waitsForKey(tab)
  page.visibilityState = 'hidden'
  try {
    await wait(700)
    const asked = looked.length
    await wait(700)
    assert.equal(looked.length, asked)
    lookup = answers
  } finally {
    page.visibilityState = 'visible'
  }
  page.dispatchEvent(new Event('visibilitychange'))
  await oldOpen(tab)
})
