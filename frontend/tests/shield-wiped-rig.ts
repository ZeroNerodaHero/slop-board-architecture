import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { settle, until } from './quiet.ts'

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

const { epochWire, wrapWire } = await import('../src/infra/shield/group-check.ts')
const { createEpoch, wrapTo } = await import('../src/infra/shield/group-keys.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner } = await import('../src/infra/shield/primitives.ts')
const { sealDm, sealGroup } = await import('../src/infra/shield/envelope.ts')
const { textInner } = await import('../src/infra/shield/inner.ts')

type Row = Record<string, unknown>
class Gate {
  reached = false
  open: () => void = () => undefined
  private opened = new Promise<void>((done) => (this.open = done))
  pass() {
    this.reached = true
    return this.opened
  }
}

let steps: { at: number; gate: Gate; all: number; names: string[] } | null = null
const step = (name: string) => {
  if (!steps) return null
  steps.names.push(name)
  return ++steps.all === steps.at ? steps.gate.pass() : null
}

Error.stackTraceLimit = 30
const gone = new Set<string>()
const whose = () => /\?tab=(w\d+)/.exec(new Error().stack ?? '')?.[1] ?? ''
let cut: { tab: string; at: number; names: string[] } | null = null
const cutHere = (tab: string, name: string) => {
  if (cut?.tab === tab && !gone.has(tab) && cut.names.push(name) === cut.at) gone.add(tab)
  return gone.has(tab)
}
let held: { tab: string; gate: Gate } | null = null
const heldHere = (tab: string) => {
  if (held?.tab !== tab || held.gate.reached) return null
  return held.gate.pass()
}

const later = () => new Promise<void>((done) => setImmediate(done))
type Req = { result?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void }
const disk = new Map<string, Map<string, unknown>>()
let line: Promise<unknown> = Promise.resolve()

function transaction(names: string | string[], mode = 'readonly') {
  const tab = whose()
  const waiting: { req: Req; act: () => unknown }[] = []
  const tx: Record<string, unknown> = { error: null }
  const add = (act: () => unknown): Req => {
    const req: Req = {}
    waiting.push({ req, act })
    return req
  }
  tx.objectStore = (name: string) => {
    assert.ok([names].flat().includes(name), `${name} is not in this transaction`)
    const rows = disk.get(name)!
    return {
      get: (key: string) => add(() => structuredClone(rows.get(key))),
      getKey: (key: string) => add(() => (rows.has(key) ? key : undefined)),
      count: () => add(() => rows.size),
      put: (value: unknown, key: string) =>
        add(() => {
          puts.push(name)
          rows.set(key, structuredClone(value))
        }),
      delete: (key: string) => add(() => void rows.delete(key)),
      clear: () => add(() => rows.clear()),
      getAll: ({ lo, hi }: { lo: string; hi: string }) => add(() => [...rows].filter(([key]) => key >= lo && key <= hi).map(([, row]) => row))
    }
  }
  const what = `store ${[names].flat().join('+')}`
  line = line.then(async () => {
    await later()
    await heldHere(tab)
    if (cutHere(tab, `before ${what}`) || gone.has(tab)) return
    if (mode === 'readonly' && [names].flat().includes('seen') && missedReads > 0 && missedReads--) return (tx.onabort as (() => void) | undefined)?.()
    if (broken === 'all' || (broken === 'writes' && mode === 'readwrite')) return (tx.onabort as (() => void) | undefined)?.()
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      next.req.result = next.act()
      next.req.onsuccess?.()
      await later()
    }
    if (cutHere(tab, `after ${what}`)) return
    const held = step(what)
    const say = () => (tx.oncomplete as (() => void) | undefined)?.()
    if (held) void held.then(say)
    else say()
  })
  return tx
}

const heard = new EventTarget()
const kept = new Map<string, string>()
let deaf = false
let room = Infinity
let shut = false
const refused = () => {
  if (shut) throw new DOMException('refused', 'SecurityError')
}
let broken: 'nothing' | 'writes' | 'all' = 'nothing'
let missedReads = 0
let puts: string[] = []
const setMark = (key: string, value: string) => {
  refused()
  const tab = whose()
  if (gone.has(tab)) return
  if ((kept.get(key)?.length ?? 0) + room < value.length) throw new DOMException('no room', 'QuotaExceededError')
  kept.set(key, value)
  cutHere(tab, `after ${key} is written`)
  if (!deaf) setImmediate(() => heard.dispatchEvent(new Event('storage')))
}
const dropMark = (key: string) => {
  refused()
  const tab = whose()
  if (gone.has(tab)) return
  if (kept.delete(key)) cutHere(tab, `after ${key} is dropped`)
}
const listening = (type: string, run: (event: Event) => void) => {
  const tab = whose()
  heard.addEventListener(type, (event) => gone.has(tab) || run(event))
}
const boxes = new Map<string, Map<string, string>>()
const own = () => {
  refused()
  const box = boxes.get(whose()) ?? new Map<string, string>()
  return boxes.set(whose(), box) && box
}
class Port {
  onmessage: ((e: { data: object }) => void) | null = null
  start() {}
  close() {}
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind !== 'set') return
    setImmediate(() => {
      this.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
      this.onmessage?.({ data: { kind: 'frame', frame: { type: 'subbed', rev: 1, topics: msg.topics, refused: [], evicted: [] } } })
    })
  }
}
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  location: new URL('http://local/groups/club'),
  addEventListener: listening,
  removeEventListener: heard.removeEventListener.bind(heard),
  localStorage: { getItem: (key: string) => refused() ?? kept.get(key) ?? null, setItem: setMark, removeItem: dropMark },
  sessionStorage: { getItem: (key: string) => own().get(key) ?? null, setItem: (key: string, value: string) => void (gone.has(whose()) || own().set(key, value)), removeItem: (key: string) => void (gone.has(whose()) || own().delete(key)) },
  SharedWorker: class {
    port = new Port()
  },
  IDBKeyRange: { bound: (lo: string, hi: string) => ({ lo, hi }) },
  indexedDB: {
    databases: async () => {
      await heldHere(whose())
      return [{ name: 'shield' }]
    },
    open: () => {
      const request: Req = {
        result: {
          version: 1,
          get objectStoreNames() {
            return [...disk.keys()]
          },
          createObjectStore: (name: string) => void disk.set(name, new Map()),
          close: () => undefined,
          transaction
        }
      }
      setImmediate(() => {
        request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    }
  }
})
const subtle = crypto.subtle as unknown as Record<string, (...asked: unknown[]) => Promise<unknown>>
for (const name of ['decrypt', 'encrypt', 'importKey', 'unwrapKey', 'deriveBits', 'verify', 'sign', 'wrapKey', 'digest']) {
  const real = subtle[name]!.bind(crypto.subtle)
  subtle[name] = async (...asked) => {
    await step(name)
    return real(...asked)
  }
}

const person = (name: string, digit: string) => {
  const id = `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`
  const phrase = newPhrase()
  const keys = derive(phrase, id)
  const pub = publicOf(keys, id, 1)
  return { name, id, phrase, signer: rawSigner(keys, id), pub, wire: toWire(pub) }
}
type Person = ReturnType<typeof person>
const ANN = person('ann', '1')
const BEN = person('ben', '2')
const CAT = person('cat', '5')
const SID = '33333333-3333-4333-8333-333333333333'
const GENERAL = '44444444-4444-4444-8444-444444444444'
const { K, epoch } = await createEpoch(BEN.signer, SID, 1, 'create', [ANN.id, BEN.id, CAT.id], null)
const wraps = new Map<string, unknown>()
for (const one of [ANN, CAT]) wraps.set(one.id, wrapWire(await wrapTo(BEN.signer, one.pub, SID, 1, K)))

let cookie: Person | null = ANN
let annsWire = ANN.wire
let dmLines = new Map<Person, Row[]>()
let groupLines: Row[] = []
let rowId = 100
const SENT = 999
const wireOf = (who: Person | null) => (who === ANN ? annsWire : who?.wire)
const dmFrom = async (from: Person, to: Person, text: string) => ({ id: ++rowId, from: from.name, to: to.name, text: '', at: Date.now(), images: [], reply: null, sealed: (await sealDm(from.signer, to.pub, textInner(text))).wire })
const groupFrom = async (from: Person, text: string) => ({
  id: `s${++rowId}`, from: from.name, from_id: from.id, verified: true, groups: [], avatar: null, at: Date.now(), reactions: [], channel: 'general',
  sealed: (await sealGroup(from.signer, { sid: SID, cid: GENERAL, epoch: 1, K }, textInner(text))).wire
})
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const path = decodeURIComponent(new URL(String(input), 'http://local').pathname)
  const who = cookie
  const method = init.method ?? 'GET'
  const tab = whose()
  const never = new Promise<Response>(() => undefined)
  if (cutHere(tab, `before ${method} ${path}`)) return never
  const said = await answerOf(path, method, init, who)
  if (cutHere(tab, `after ${method} ${path}`)) return never
  await step(`${method} ${path}`)
  return said
}) as typeof fetch
async function answerOf(path: string, method: string, init: RequestInit, who: Person | null) {
  const body = () => JSON.parse(String(init.body)) as Row
  if (path === '/api/me') return Response.json({ id: who?.id ?? null, name: who?.name ?? null })
  if (path === '/api/login') {
    cookie = body().name === 'cat' ? CAT : ANN
    return Response.json({ name: cookie.name })
  }
  if (path === '/api/logout') {
    cookie = null
    return Response.json(null)
  }
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: false, groups: true, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'local' })
  if (path === '/api/shield/me') return Response.json({ key: wireOf(who) ?? null, history: [], logins: 1 })
  if (path === '/api/shield/keys' && method === 'PUT') {
    annsWire = { ...annsWire, ...body() }
    return Response.json({ key: annsWire })
  }
  if (path === '/api/shield/keys/ben') return Response.json(BEN.wire)
  if (path === '/api/groups/club')
    return Response.json({
      name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 3, mine: !!who, public: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: { appearance: false, roles: false, channels: false, kick: false, ban: false }, roles: [], roster: [], roster_next: null, holders: {},
      channels: [{ name: 'general', uid: GENERAL, about: '', home: true, can_delete: false }],
      shield: who ? { id: SID, epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 } : null
    })
  if (path === '/api/groups/club/shield' && method === 'POST') return Response.json({ shield_id: body().shield_id, epoch: 1 })
  if (path === '/api/groups/club/shield')
    return Response.json({ shield_id: SID, epoch: 1, rotate_since: null, epochs: [epochWire(epoch)], my_wraps: [wraps.get(who?.id ?? '')].filter(Boolean), keepers: [], owners: ['ben'], keeper: false, members: [ANN, BEN, CAT].map((one) => ({ name: one.name, id: one.id, kid: one.wire.kid })), pending: [], awaiting_keys: [] })
  if (path === '/api/groups/club/shield/keys') return Response.json([ANN.wire, BEN.wire, CAT.wire])
  if (method === 'POST' && (path.endsWith('/sealed') || path === '/api/dm/ben')) {
    const { sealed } = body()
    const base = { from: who!.name, verified: true, groups: [], avatar: null, at: Date.now(), reactions: [], sealed }
    const id = ++rowId
    return Response.json(path === '/api/dm/ben' ? { ...base, id, to: 'ben', text: '', images: [], reply: null } : { ...base, id: `s${SENT}`, from_id: who!.id, channel: 'general' }, { status: 201 })
  }
  if (path.endsWith('/sealed')) return Response.json({ lines: who ? groupLines : [], next: null })
  if (path.endsWith('/messages')) return Response.json({ general: [] })
  if (path === '/api/dms') return Response.json([{ id: BEN.id, name: 'ben', avatar: null, verified: true, bio: '', presence: 'online', unread: 0 }])
  if (path === '/api/dm/ben')
    return Response.json({ name: 'ben', friends: true, lines: (who && dmLines.get(who)) ?? [], shield: { on: true, by: null, at: null, optin: false, pending: null }, keys: { me: wireOf(who)?.kid ?? null, them: BEN.wire } })
  return Response.json({})
}

let tabs = 0
async function visit(reloaded?: string) {
  const name = `w${++tabs}`
  boxes.set(name, new Map(boxes.get(reloaded ?? '')))
  const tag = `?tab=${name}`
  const src = <T>(file: string) => import(new URL(`../src/infra/${file}${tag}`, import.meta.url).href) as Promise<T>
  const { store } = await src<typeof import('../src/infra/store.ts')>('store.ts')
  const auth = await src<typeof import('../src/infra/atoms/auth-atoms.ts')>('atoms/auth-atoms.ts')
  const state = await src<typeof import('../src/infra/atoms/shield-state.ts')>('atoms/shield-state.ts')
  const dms = await src<typeof import('../src/infra/atoms/dm-atoms.ts')>('atoms/dm-atoms.ts')
  const shield = await src<typeof import('../src/infra/atoms/shield-atoms.ts')>('atoms/shield-atoms.ts')
  const rooms = await src<typeof import('../src/infra/atoms/room-atoms.ts')>('atoms/room-atoms.ts')
  const chats = await src<typeof import('../src/infra/atoms/chat-atoms.ts')>('atoms/chat-atoms.ts')
  const group = await src<typeof import('../src/infra/shield/group-crypto.ts')>('shield/group-crypto.ts')
  const dm = await src<typeof import('../src/infra/shield/dm-crypto.ts')>('shield/dm-crypto.ts')
  const mark = await src<typeof import('../src/infra/login-mark.ts')>('login-mark.ts')
  const { followLogin } = await src<typeof import('../src/infra/atoms/profile-atoms.ts')>('atoms/profile-atoms.ts')
  const { startEvents } = await src<typeof import('../src/infra/events.ts')>('events.ts')
  followLogin()
  store.sub(auth.accountAtom, dms.closeAllDms)
  startEvents()
  await auth.loadMe()
  const shown = () => store.get(state.shieldStateAtom)
  const ready = async (who: Person) => {
    await until(() => store.get(auth.myIdAtom) === who.id && ['locked', 'ready'].includes(shown()), 'the keys never loaded')
    if (shown() === 'locked') assert.equal(await shield.unlockShield(who.phrase), 'ok')
    await settle()
  }
  const signIn = async (who: Person) => {
    assert.equal(await auth.login(who.name, 'password'), true)
    await ready(who)
  }
  const leaveChats = () => {
    rooms.leaveRoom()
    dms.closeAllDms()
  }
  const openChat = () => {
    dms.selectDm('ben')
    return dms.loadThread('ben')
  }
  const openGroup = () => {
    rooms.leaveRoom()
    rooms.enterRoom('club')
    chats.serverChat('club').showChannel('general')
  }
  return { name, store, auth, dms, shield, group, dm, mark, shown, ready, signIn, leaveChats, openChat, openGroup }
}
export type Tab = Awaited<ReturnType<typeof visit>>
type Act = (tab: Tab, other: Tab) => unknown

const tab = await visit()
const other = await visit()
const hear = async () => {
  deaf = false
  heard.dispatchEvent(new Event('storage'))
  await settle()
}

async function begin() {
  steps = null
  tab.leaveChats()
  await hear()
  cookie = ANN
  for (const one of [tab, other]) if (one.store.get(one.auth.myIdAtom) !== ANN.id) await one.auth.login('ann', 'password')
  await settle()
  await tab.shield.lockShield()
  await settle()
  for (const rows of disk.values()) rows.clear()
  dmLines = new Map()
  for (const one of [tab, other]) {
    await one.shield.loadShield()
    await one.ready(ANN)
  }
  assert.deepEqual([tab.shown(), other.shown()], ['ready', 'ready'])
}
let alone = false
beforeEach(() => (alone ? undefined : begin()))
after(() => setTimeout(() => process.exit(), 50).unref())

const FIRST = [await groupFrom(BEN, 'one')]
groupLines = [...FIRST]
const works: Record<string, (tab: Tab) => Promise<() => unknown>> = {
  'a private chat opens': async (tab) => {
    dmLines.set(ANN, [await dmFrom(BEN, ANN, 'one'), await dmFrom(ANN, BEN, 'two')])
    await tab.dms.loadDms()
    return () => tab.openChat()
  },
  'a private message is sent': async (tab) => {
    await tab.dms.loadDms()
    await tab.openChat()
    return () => tab.dm.sendSealed('ben', 'hi', null, null, `k${rowId}`, 'ann')
  },
  'a friend is marked as checked': async (tab) => {
    await tab.dms.loadDms()
    await tab.openChat()
    return () => tab.dm.verifyPeer('ben', true, BEN.wire)
  },
  'a mark is taken back': async (tab) => {
    await tab.dms.loadDms()
    await tab.openChat()
    return () => tab.dm.verifyPeer('ben', false, BEN.wire)
  },
  'words about a key are read': async (tab) => {
    await tab.dms.loadDms()
    await tab.openChat()
    await settle()
    disk.get('peers')!.set(BEN.id, { ...(disk.get('peers')!.get(BEN.id) as Row), untold: true })
    return () => tab.dm.sawKeys('ben')
  },
  'an encrypted group opens': async (tab) => () => tab.openGroup(),
  'a group message is sent': async (tab) => {
    tab.openGroup()
    return () => tab.group.send('club', 'general', 'hi', null, { pictures: [], video: null, voice: null } as never, `k${rowId}`, 'ann')
  },
  'a group is encrypted': async (tab) => {
    tab.openGroup()
    return () => tab.group.flip('club', [])
  }
}

const stops: Record<string, Act> = {
  'a lock here': (tab) => tab.shield.lockShield(),
  'a lock in another tab': (_, other) => other.shield.lockShield(),
  'a lock in another tab, heard late': (_, other) => {
    deaf = true
    return other.shield.lockShield()
  },
  'a sign out here': (tab) => tab.auth.logout(),
  'a sign out in another tab': (_, other) => other.auth.logout(),
  'another account in another tab, heard late': async (_, other) => {
    deaf = true
    await other.auth.logout()
    await other.signIn(CAT)
  }
}

const rowsNow = () => new Map([...disk].flatMap(([store, rows]) => [...rows].map(([key, value]) => [`${store}/${key}`, value] as const)))

async function atEachStep(work: (tab: Tab) => Promise<() => unknown>, stop: Act, atOnce: boolean, check: (when: string, before: Map<string, unknown>) => unknown) {
  for (let at = 1; ; at++) {
    assert.ok(at < 40, 'the work never ends')
    if (at > 1) await begin()
    const go = await work(tab)
    await settle()
    const mine = { at, gate: new Gate(), all: 0, names: [] as string[] }
    steps = mine
    const done = Promise.resolve(go())
    await settle()
    steps = null
    if (!mine.gate.reached) return assert.ok(at > 1, 'nothing was held')
    const stopped = stop(tab, other)
    if (atOnce) mine.gate.open()
    await stopped
    await settle()
    const before = rowsNow()
    mine.gate.open()
    await done
    await settle()
    await check(`step ${at}, ${mine.names[at - 1]}`, before)
  }
}

const late: string[] = []
const pinsAgain = (work: string, stop: string) => work === 'a private chat opens' && stop.startsWith('a lock')
const goesOn: Record<string, Act> = {
  'the keys load again': (tab) => tab.shield.loadShield(),
  'the same account signs in again in another tab': (_, other) => other.mark.tellLogin('in'),
  'another tab loads its keys': (_, other) => other.shield.loadShield()
}
const rowOf = (id: unknown) => Number(String(id).replace('s', ''))
const saves: Record<string, () => unknown[]> = {
  'a private chat opens': () => dmLines.get(ANN)!.map(({ id }) => id),
  'a private message is sent': () => [rowId],
  'an encrypted group opens': () => groupLines.map(({ id }) => id),
  'a group message is sent': () => [SENT]
}
const missing = (what: string) => {
  const kept = [...disk.get('cache')!.keys()].map((key) => Number(key.split(':').at(-1)))
  const listed = [...disk.get('seen')!.values()].flatMap((row) => (row as { pairs: [string, number][] }).pairs.map(([, id]) => id))
  const ids = saves[what]!().map(rowOf)
  const lists = what === 'a group message is sent' ? [] : ids.filter((id) => !listed.includes(id)).map(() => 'seen')
  const pins = what.includes('private') && !disk.get('peers')!.has(BEN.id) ? ['peers'] : []
  const keys = what.includes('group') && disk.get('groupKeys')!.size !== 1 ? ['groupKeys'] : []
  return [...ids.filter((id) => !kept.includes(id)).map(() => 'cache'), ...lists, ...pins, ...keys]
}

export function holdsEveryStep(mine: (work: string) => boolean) {
  for (const [what, work] of Object.entries(works).filter(([name]) => mine(name)))
    for (const [how, stop] of Object.entries(stops))
      test(`${what}: nothing is saved after ${how}`, async () => {
        late.length = 0
        const saved = (when: string, before: Map<string, unknown>) => {
          for (const [key, value] of rowsNow()) if (before.get(key) !== value && !(key.startsWith('peers/') && pinsAgain(what, how))) late.push(`${when}: ${key.split('/')[0]}`)
        }
        await atEachStep(work, stop, false, async (when, before) => {
          saved(when, before)
          tab.leaveChats()
          await hear()
          saved(`${when}, heard`, before)
        })
        assert.deepEqual(late, [])
      })

  for (const what of ['a private chat opens', 'an encrypted group opens'].filter(mine))
    for (const how of ['a lock here', 'a lock in another tab', 'a sign out here', 'a sign out in another tab'])
      test(`${what}: nothing is left when a step ends together with ${how}`, async () => {
        late.length = 0
        await atEachStep(works[what]!, stops[how]!, true, (when) => {
          for (const key of rowsNow().keys()) if (key !== 'device/pref' && !(key.startsWith('peers/') && how.startsWith('a lock'))) late.push(`${when}: ${key.split('/')[0]}`)
        })
        assert.deepEqual(late, [])
      })

  for (const what of Object.keys(saves).filter(mine))
    for (const [how, act] of Object.entries(goesOn))
      test(`${what}: everything is saved when ${how}`, async () => {
        late.length = 0
        await atEachStep(works[what]!, act, false, (when) => late.push(...missing(what).map((store) => `${when}: ${store}`)))
        assert.deepEqual(late, [])
      })
}

export function nextAccount() {
  for (const atOnce of [false, true])
    test(`the next account keeps only its own lists${atOnce ? ', also when a step ends together with the sign out' : ''}`, async () => {
      late.length = 0
      await atEachStep(works['a private chat opens']!, (tab) => tab.auth.logout(), atOnce, async (when) => {
        const line = await dmFrom(BEN, CAT, 'for cat')
        dmLines.set(CAT, [line])
        await tab.signIn(CAT)
        await tab.dms.loadDms()
        await tab.openChat()
        await settle()
        const lists = [...disk.get('seen')!.entries()].map(([from, row]) => [from, (row as { pairs: unknown[] }).pairs.length])
        if (JSON.stringify(lists) !== JSON.stringify([[BEN.id, 1]])) late.push(`${when}: ${lists.map(([, count]) => count).join()}`)
      })
      assert.deepEqual(late, [])
    })
}

export const people = { ANN, BEN, CAT }
export const world = {
  visit,
  hear,
  disk,
  marks: kept,
  close: (tab: Tab) => void gone.add(tab.name),
  cutOff: (tab: Tab, at: number) => (cut = { tab: tab.name, at, names: [] }),
  hold: (tab?: Tab) => {
    held = { tab: tab?.name ?? `w${tabs + 1}`, gate: new Gate() }
    return held.gate
  },
  pauseAt: (at: number) => (steps = { at, gate: new Gate(), all: 0, names: [] }).gate,
  hearLate: () => void (deaf = true),
  noRoom: () => void (room = 0),
  noStorage: () => void (shut = true),
  breakStorage: (what: typeof broken) => void (broken = what),
  begin: () => {
    alone = true
    for (let n = 1; n <= tabs; n++) gone.add(`w${n}`)
    for (const rows of disk.values()) rows.clear()
    kept.clear()
    cut = null
    held?.gate.open()
    held = null
    steps?.gate.open()
    steps = null
    shut = false
    room = Infinity
    broken = 'nothing'
    missedReads = 0
    puts = []
    deaf = false
    groupLines = [...FIRST]
    cookie = ANN
    annsWire = ANN.wire
    dmLines = new Map()
  },
  signedInAs: (who: Person | null) => void (cookie = who),
  signedIn: () => cookie,
  missReads: (times: number) => void (missedReads = times),
  saved: () => puts.splice(0),
  says: async (text: string) => {
    const said = [await dmFrom(BEN, ANN, text), await groupFrom(BEN, text)] as const
    dmLines.set(ANN, [...(dmLines.get(ANN) ?? []), said[0]])
    groupLines = [...groupLines, said[1]]
    return said
  },
  repeats: (at: number) => {
    const lines = dmLines.get(ANN)!
    dmLines.set(ANN, [...lines, { ...lines.at(at)!, id: ++rowId }])
    groupLines = [...groupLines, { ...groupLines.at(at)!, id: `s${++rowId}` }]
  },
  chatWith: async () => void dmLines.set(ANN, [await dmFrom(BEN, ANN, 'one'), await dmFrom(ANN, BEN, 'two')])
}
