import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, test } from 'node:test'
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

const { sealGroup } = await import('../src/infra/shield/envelope.ts')
const { epochWire, wrapWire } = await import('../src/infra/shield/group-check.ts')
const { createEpoch, wrapTo } = await import('../src/infra/shield/group-keys.ts')
const { textInner } = await import('../src/infra/shield/inner.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner } = await import('../src/infra/shield/primitives.ts')

type Row = Record<string, unknown> & { id: string; channel: string }
type Range = { lo: string; hi: string }
type Req = { result?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void }
class Gate {
  reached = false
  open: () => void = () => undefined
  private opened = new Promise<void>((done) => (this.open = done))
  pass() {
    this.reached = true
    return this.opened
  }
}

const disk = new Map<string, Map<string, unknown>>()
let refuses: 'nothing' | 'writes' | 'puts' = 'nothing'
let line: Promise<unknown> = Promise.resolve()
const later = () => new Promise<void>((done) => setImmediate(done))
function transaction(_: unknown, mode = 'readonly') {
  const waiting: { req: Req; act: () => unknown }[] = []
  const undo: (() => void)[] = []
  const tx: Record<string, unknown> = { error: null }
  const add = (act: () => unknown): Req => {
    const req: Req = {}
    waiting.push({ req, act })
    return req
  }
  const write = (rows: Map<string, unknown>, act: () => unknown) =>
    add(() => {
      const before = new Map(rows)
      undo.push(() => {
        rows.clear()
        for (const [key, value] of before) rows.set(key, value)
      })
      act()
    })
  tx.objectStore = (name: string) => {
    const rows = disk.get(name)!
    const within = ({ lo, hi }: Range) => [...rows.keys()].filter((key) => key >= lo && key <= hi).sort()
    return {
      get: (key: string) => add(() => structuredClone(rows.get(key))),
      getKey: (key: string) => add(() => (rows.has(key) ? key : undefined)),
      count: () => add(() => rows.size),
      put: (value: unknown, key: string) =>
        write(rows, () => {
          if (refuses === 'puts') throw new Error('no room')
          rows.set(key, structuredClone(value))
        }),
      delete: (key: string | Range) => write(rows, () => (typeof key === 'string' ? [key] : within(key)).forEach((one) => rows.delete(one))),
      clear: () => write(rows, () => rows.clear()),
      getAll: (range: Range) => add(() => within(range).map((key) => structuredClone(rows.get(key)))),
      getAllKeys: (range: Range, count = Infinity) => add(() => within(range).slice(0, count))
    }
  }
  line = line.then(async () => {
    await later()
    const abort = () => {
      for (const back of undo.reverse()) back()
      ;(tx.onabort as (() => void) | undefined)?.()
    }
    if (refuses === 'writes' && mode === 'readwrite') return abort()
    try {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        next.req.result = next.act()
        next.req.onsuccess?.()
        await later()
      }
    } catch {
      return abort()
    }
    ;(tx.oncomplete as (() => void) | undefined)?.()
  })
  return tx
}

const heard = new EventTarget()
const marks = new Map<string, string>()
class Port {
  static all: Port[] = []
  onmessage: ((e: { data: object }) => void) | null = null
  constructor() {
    Port.all.push(this)
  }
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
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  location: new URL('http://local/'),
  matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard),
  localStorage: {
    getItem: (key: string) => marks.get(key) ?? null,
    setItem: (key: string, value: string) => {
      marks.set(key, value)
      setImmediate(() => heard.dispatchEvent(new Event('storage')))
    },
    removeItem: (key: string) => void marks.delete(key)
  },
  SharedWorker: class {
    port = new Port()
  },
  IDBKeyRange: { bound: (lo: string, hi: string) => ({ lo, hi }) },
  indexedDB: {
    databases: async () => [{ name: 'shield' }],
    open: () => {
      const opened: Req = {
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
        opened.onupgradeneeded?.()
        opened.onsuccess?.()
      })
      return opened
    }
  }
})

let sealing: { gate: Gate; words: string } | null = null
const subtle = crypto.subtle as unknown as Record<string, (...asked: unknown[]) => Promise<unknown>>
const encrypt = subtle.encrypt!.bind(crypto.subtle)
subtle.encrypt = async (...asked) => {
  const held = sealing
  if (held && !held.gate.reached && Buffer.from(asked[2] as Uint8Array).toString().includes(held.words)) await held.gate.pass()
  return encrypt(...asked)
}
const holdKeeping = (words: string) => (sealing = { gate: new Gate(), words }).gate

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
const PEOPLE = [ANN, BEN, CAT]
const GENERAL = '44444444-4444-4444-8444-444444444444'
const CLIPS = '00000000-4444-4444-8444-444444444445'
const DEN_GENERAL = '66666666-4444-4444-8444-444444444444'
const groupOf = async (sid: string, channels: Record<string, string>) => {
  const { K, epoch } = await createEpoch(BEN.signer, sid, 1, 'create', PEOPLE.map((one) => one.id), null)
  const wraps = new Map(await Promise.all(PEOPLE.map(async (one) => [one.id, wrapWire(await wrapTo(BEN.signer, one.pub, sid, 1, K))] as const)))
  return { sid, K, epoch, wraps, channels }
}
const club = await groupOf('33333333-3333-4333-8333-333333333333', { general: GENERAL, clips: CLIPS })
const den = await groupOf('88888888-8888-4888-8888-888888888888', { general: DEN_GENERAL })
const groups: Record<string, typeof club> = { club, den }

const say = async (n: number, { by = BEN, channel = 'general', reply = null as number | null, group = club } = {}): Promise<Row> => ({
  id: `s${n}`, from: by.name, from_id: by.id, verified: true, groups: [], avatar: null, at: n * 1000, reactions: [], channel,
  sealed: (await sealGroup(by.signer, { sid: group.sid, cid: group.channels[channel]!, epoch: 1, K: group.K }, textInner(`word${n}`, { reply: reply === null ? null : { id: `s${reply}` } }))).wire
})
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const rowOf = (id: string) => Number(id.slice(1))
const TEN = await Promise.all(range(1, 10).map((n) => say(n, n === 8 ? { reply: 5 } : n === 4 ? { channel: 'clips' } : {})))
const LONG = await Promise.all(range(1, 120).map((n) => say(n, n === 118 ? { reply: 20 } : {})))
const DEN = await Promise.all([say(201, { group: den }), say(202, { group: den })])

let who: Person | null = ANN
let mail: Record<string, Row[]> = {}
let mine = new Set<string>()
let channels: Record<string, string[]> = {}
let asked: string[] = []
let answering: ((path: string) => Promise<void> | void) | null = null
let listFails = false
const outside = () => Response.json({ error: 'join the group first' }, { status: 403 })
function pageOf(rows: Row[], q: URLSearchParams) {
  const limit = Number(q.get('limit') ?? 50)
  const [before, newer, around] = [q.get('before'), q.get('after'), q.get('around')]
  if (newer) return { lines: rows.filter((r) => rowOf(r.id) > rowOf(newer)).slice(0, limit), next: null }
  const half = around ? Math.max(1, Math.floor(limit / 2)) : limit
  const top = around ? rowOf(around) + 1 : before ? rowOf(before) : Infinity
  const older = rows.filter((r) => rowOf(r.id) < top)
  const lines = older.slice(-half)
  return { lines: [...lines, ...(around ? rows.filter((r) => rowOf(r.id) >= top).slice(0, limit - half) : [])], next: older.length > half ? lines[0]!.id : null }
}
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://local')
  const path = decodeURIComponent(url.pathname)
  const method = init.method ?? 'GET'
  const me = who
  if (path === '/api/me') return Response.json({ id: me?.id ?? null, name: me?.name ?? null })
  if (path === '/api/login') {
    who = PEOPLE.find((one) => one.name === (JSON.parse(String(init.body)) as { name: string }).name)!
    return Response.json({ id: who.id, name: who.name })
  }
  if (path === '/api/logout') {
    who = null
    return Response.json(null)
  }
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'local' })
  if (path === '/api/shield/me') {
    await answering?.(path)
    return Response.json({ key: me?.wire ?? null, history: [], logins: 1 })
  }
  if (path === '/api/explore') {
    const yours = [...mine].map((name, i) => ({ name, badge: name, color: '#f2cc60', members: 3, mine: true, public: false, owner: false, channels: [], created_at: i }))
    await answering?.(path)
    return listFails ? Response.json({ error: 'broke' }, { status: 400 }) : Response.json({ yours, discover: [], groups_per_owner: 5 })
  }
  if (path === '/api/groups') return Response.json([])
  const [, name, rest] = /^\/api\/groups\/(\w+)(.*)$/.exec(path) ?? []
  const group = groups[name ?? '']
  if (!name || !group || !me) return Response.json({})
  const inside = mine.has(name)
  if (method === 'POST' && rest === '/leave') {
    mine.delete(name)
    return new Response(null, { status: 204 })
  }
  if (rest === '')
    return Response.json({
      name, badge: name, color: '#f2cc60', about: '', members: 3, mine: inside, public: false, owner: false, icon: null, banner: null, member_order: 'name',
      perms: { appearance: false, roles: false, channels: false, kick: false, ban: false }, roles: [], roster: [], roster_next: null, holders: {},
      channels: inside ? channels[name]!.map((channel) => ({ name: channel, uid: group.channels[channel], about: '', home: channel === 'general', can_delete: false })) : [],
      shield: inside ? { id: group.sid, epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 } : null
    })
  if (!inside) return outside()
  if (rest === '/shield')
    return Response.json({
      shield_id: group.sid, epoch: 1, rotate_since: null, epochs: [epochWire(group.epoch)], my_wraps: [group.wraps.get(me.id)], keepers: [], owners: ['ben'], keeper: false,
      members: PEOPLE.map((one) => ({ name: one.name, id: one.id, kid: one.wire.kid })), pending: [], awaiting_keys: []
    })
  if (rest === '/shield/keys') return Response.json(PEOPLE.map((one) => one.wire))
  const [, channel] = /^\/channels\/(\w+)\/sealed$/.exec(rest ?? '') ?? []
  if (channel) {
    const rows = mail[name]!.filter((row) => row.channel === channel)
    asked.push(`${channel}${url.search.replace(/limit=\d+/, '').replace(/[?&]+/g, ' ').trimEnd()}`)
    const answer = pageOf(rows, url.searchParams)
    await answering?.(asked.at(-1)!)
    return Response.json(answer)
  }
  if (method === 'DELETE') {
    const id = path.split('/').at(-1)!
    mail[name] = mail[name]!.filter((row) => row.id !== id)
    return new Response(null, { status: 204 })
  }
  if (rest === '/messages') return Response.json(Object.fromEntries(channels[name]!.map((one) => [one, []])))
  return Response.json({})
}) as typeof fetch

let tabs = 0
let closing: (() => void)[] = []
async function visit(waits = true) {
  const tag = `?tab=t${++tabs}`
  const src = <T>(file: string) => import(new URL(`../src/infra/${file}${tag}`, import.meta.url).href) as Promise<T>
  const { store } = await src<typeof import('../src/infra/store.ts')>('store.ts')
  const auth = await src<typeof import('../src/infra/atoms/auth-atoms.ts')>('atoms/auth-atoms.ts')
  const state = await src<typeof import('../src/infra/atoms/shield-state.ts')>('atoms/shield-state.ts')
  const shield = await src<typeof import('../src/infra/atoms/shield-atoms.ts')>('atoms/shield-atoms.ts')
  const lists = await src<typeof import('../src/infra/atoms/groups-atoms.ts')>('atoms/groups-atoms.ts')
  const rooms = await src<typeof import('../src/infra/atoms/room-atoms.ts')>('atoms/room-atoms.ts')
  const chats = await src<typeof import('../src/infra/atoms/chat-atoms.ts')>('atoms/chat-atoms.ts')
  const sealed = await src<typeof import('../src/infra/atoms/shield-group-atoms.ts')>('atoms/shield-group-atoms.ts')
  const { cachePut } = await src<typeof import('../src/infra/shield/dm-store.ts')>('shield/dm-store.ts')
  const { followLogin } = await src<typeof import('../src/infra/atoms/profile-atoms.ts')>('atoms/profile-atoms.ts')
  const { startEvents } = await src<typeof import('../src/infra/events.ts')>('events.ts')
  followLogin()
  startEvents()
  const port = Port.all.at(-1)!
  closing.push(() => {
    rooms.leaveRoom()
    port.onmessage = null
  })
  await auth.loadMe()
  const ready = async () => {
    await until(() => ['locked', 'ready'].includes(store.get(state.shieldStateAtom)), 'the keys never loaded')
    if (store.get(state.shieldStateAtom) === 'locked') assert.equal(await shield.unlockShield(who!.phrase), 'ok')
    await settle()
  }
  if (waits) await ready()
  const chat = (group = 'club') => chats.serverChat(group)
  const lines = (group?: string) => store.get(chat(group).linesAtom)
  const open = async (group = 'club', channel = 'general') => {
    rooms.leaveRoom()
    rooms.enterRoom(group)
    chat(group).showChannel(channel)
    await until(() => store.get(sealed.groupKeysAtom)?.state === 'ready', `${group} never opened`)
    await settle()
  }
  const hear = async (frame: Record<string, unknown>, group = 'club') => {
    port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group, ...frame } } })
    await settle()
  }
  return {
    store,
    auth,
    state,
    shield,
    lists,
    rooms,
    chat,
    cachePut,
    ready,
    open,
    hear,
    ids: (group?: string) => lines(group).map((l) => rowOf(l.id)),
    shut: (group?: string) => lines(group).filter((l) => l.lock !== 'ok').map((l) => rowOf(l.id)),
    quote: (n: number) => {
      const reply = lines().find((l) => l.id === `s${n}`)?.reply
      const gone = reply && (reply.gone || store.get(chat().deletedAtom).has(chats.lineKey('general', reply.id)))
      return gone ? 'gone' : (reply?.text ?? 'none')
    },
    drop: (n: number, channel = 'general') => hear({ what: 'sealed_delete', channel, id: `s${n}` }),
    says: (row: Row) => hear({ what: 'sealed', channel: row.channel, line: row })
  }
}
const cacheKeys = () => [...disk.get('cache')!.keys()]
const kept = (group = club) => cacheKeys().filter((key) => key.startsWith(`group:${group.sid}:`)).map((key) => Number(key.split(':').at(-1))).sort((a, b) => a - b)
const about = (group = club) => [...disk.get('cache')!.keys(), ...disk.get('groupKeys')!.keys()].filter((key) => key.includes(group.sid)).length
const without = (...rows: number[]) => void (mail.club = mail.club!.filter((row) => !rows.includes(rowOf(row.id))))
const ALL = range(1, 10).filter((n) => n !== 4)

beforeEach(async () => {
  for (const rows of disk.values()) rows.clear()
  marks.clear()
  who = ANN
  mine = new Set(['club', 'den'])
  channels = { club: ['general', 'clips'], den: ['general'] }
  mail = { club: [...TEN], den: [...DEN] }
  asked = []
})
afterEach(async () => {
  sealing?.gate.open()
  sealing = null
  answering = null
  listFails = false
  refuses = 'nothing'
  for (const close of closing.splice(0)) close()
  await settle()
})
after(() => setTimeout(() => process.exit(), 50).unref())

test('a line that is taken off the chat is taken off the kept lines, the others stay', async () => {
  const tab = await visit()
  await tab.open()
  assert.deepEqual([kept(), tab.shut()], [ALL, []])
  without(5)
  await tab.drop(5)
  assert.deepEqual([tab.ids(), kept()], [ALL.filter((n) => n !== 5), ALL.filter((n) => n !== 5)])
})

test('a line taken off by a press goes too when no news of it arrives', async () => {
  const tab = await visit()
  await tab.open()
  tab.chat().deleteOwn(tab.store.get(tab.chat().linesAtom).find((l) => l.id === 's6')!)
  await settle()
  assert.deepEqual(kept(), ALL.filter((n) => n !== 6))
})

for (const [what, went] of [['in the middle', [6]], ['at the end', [9, 10]], ['at the start', [1, 2]], ['everywhere', ALL]] as const)
  test(`lines taken off ${what} while nobody was here go with the next look`, async () => {
    const tab = await visit()
    await tab.open()
    closing.splice(0).forEach((close) => close())
    without(...went)
    const next = await visit()
    await next.open()
    const left = ALL.filter((n) => !(went as readonly number[]).includes(n))
    assert.deepEqual([next.ids(), next.shut(), kept()], [left, [], left])
  })

test('a page that comes before the keys is looked at once they are there', async () => {
  const tab = await visit()
  await tab.open()
  closing.splice(0).forEach((close) => close())
  without(6)
  let told = () => {}
  const held = new Promise<void>((open) => (told = open))
  answering = (path) => (path === '/api/shield/me' ? held : undefined)
  const next = await visit(false)
  next.rooms.enterRoom('club')
  next.chat().showChannel('general')
  await until(() => next.ids().length === 8, 'the page never came')
  await settle()
  assert.deepEqual(kept(), ALL)
  told()
  await next.ready()
  await until(() => next.shut().length === 0, 'the lines never opened')
  await settle()
  assert.deepEqual(kept(), ALL.filter((n) => n !== 6))
})

test('older lines go when their part of the chat is read again, and not before', async () => {
  mail.club = [...LONG]
  const tab = await visit()
  await tab.open()
  await tab.chat().loadOlder()
  await settle()
  assert.deepEqual(kept(), range(21, 120))
  closing.splice(0).forEach((close) => close())
  without(30, 90)
  const next = await visit()
  await next.open()
  assert.deepEqual(kept(), range(21, 120).filter((n) => n !== 90))
  await next.chat().loadOlder()
  await settle()
  assert.equal(kept().includes(30), false)
})

test('a chat with no holes is asked for once, one with a hole once more', async () => {
  const tab = await visit()
  await tab.open()
  asked = []
  await tab.open()
  assert.deepEqual(asked, ['general'])
  without(7)
  asked = []
  await tab.open()
  assert.deepEqual(asked, ['general', 'general before=s8'])
  asked = []
  await tab.open()
  assert.deepEqual(asked, ['general'])
})

test('the lines of another channel are left alone', async () => {
  const tab = await visit()
  await tab.open('club', 'clips')
  await tab.open('club', 'general')
  assert.deepEqual(kept(), range(1, 10))
  without(4)
  await tab.open('club', 'general')
  assert.deepEqual(kept(), range(1, 10))
  await tab.open('club', 'clips')
  assert.deepEqual(kept(), ALL)
})

test('a line that is taken off before it is kept is not kept afterwards', async () => {
  const tab = await visit()
  await tab.open()
  const row = await say(11)
  const gate = holdKeeping('word11')
  mail.club!.push(row)
  await tab.says(row)
  assert.equal(gate.reached, true)
  without(11)
  await tab.drop(11)
  gate.open()
  await settle()
  assert.deepEqual(kept(), ALL)
})

test('two tabs: a tab that is late does not bring a line back', async () => {
  const [tab, other] = [await visit(), await visit()]
  await tab.open()
  await other.open()
  const row = await say(11)
  mail.club!.push(row)
  const gate = holdKeeping('word11')
  await other.says(row)
  assert.equal(gate.reached, true)
  await tab.says(row)
  assert.deepEqual(kept(), [...ALL, 11])
  without(11)
  await tab.drop(11)
  assert.deepEqual(kept(), ALL)
  gate.open()
  await settle()
  assert.deepEqual(kept(), ALL)
  await other.drop(11)
  assert.deepEqual([tab.ids(), other.ids(), kept()], [ALL, ALL, ALL])
})

test('a browser that refuses to take a row off is asked again', async () => {
  const tab = await visit()
  await tab.open()
  refuses = 'writes'
  without(5, 6)
  await tab.drop(5)
  refuses = 'nothing'
  assert.deepEqual([tab.ids().includes(5), kept().includes(5)], [false, true])
  await tab.drop(6)
  assert.deepEqual(kept(), ALL.filter((n) => n !== 5 && n !== 6))
})

test('a refused row goes with the next look after a reload', async () => {
  const tab = await visit()
  await tab.open()
  refuses = 'writes'
  without(5)
  await tab.drop(5)
  closing.splice(0).forEach((close) => close())
  refuses = 'nothing'
  const next = await visit()
  await next.open()
  assert.deepEqual(kept(), ALL.filter((n) => n !== 5))
})

test('a full browser still takes a row off', async () => {
  const tab = await visit()
  await tab.open()
  refuses = 'puts'
  without(5)
  await tab.drop(5)
  assert.deepEqual(kept(), ALL.filter((n) => n !== 5))
})

test('a reply says so when its line went, on the page and after a reload', async () => {
  await (await visit()).open()
  closing.splice(0).forEach((close) => close())
  const tab = await visit()
  await tab.open()
  assert.equal(tab.quote(8), 'word5')
  without(5)
  await tab.drop(5)
  assert.equal(tab.quote(8), 'gone')
  for (const again of [1, 2]) {
    closing.splice(0).forEach((close) => close())
    const next = await visit()
    await next.open()
    assert.equal(next.quote(8), 'gone', `visit ${again}`)
  }
})

test('a reply to an older line that is still there shows it, and says so once it went', async () => {
  mail.club = [...LONG]
  const tab = await visit()
  await tab.open()
  await tab.chat().loadOlder()
  await tab.chat().loadOlder()
  await settle()
  await tab.open()
  assert.equal(tab.quote(118), 'word20')
  without(20)
  await tab.drop(20)
  await tab.open()
  assert.equal(tab.quote(118), 'gone')
})

test('notes against repeated lines hold after a line went', async () => {
  const tab = await visit()
  await tab.open()
  without(5)
  await tab.drop(5)
  const again = { ...TEN[4]!, id: 's12' }
  mail.club!.push(again)
  await tab.says(again)
  assert.deepEqual([tab.shut(), kept().includes(12)], [[12], false])
  closing.splice(0).forEach((close) => close())
  const next = await visit()
  await next.open()
  assert.deepEqual([next.shut(), kept()], [[12], ALL.filter((n) => n !== 5)])
})

const ways: Record<string, (tab: Awaited<ReturnType<typeof visit>>) => Promise<unknown>> = {
  'leaving': (tab) => tab.lists.leaveGroup('club'),
  'news of having left': (tab) => (mine.delete('club'), tab.hear({ what: 'left', who: 'ann', by: 'kick', members: 2 })),
  'news of a ban': (tab) => (mine.delete('club'), tab.hear({ what: 'banned', who: 'ann', reason: '', members: 2 })),
  'news that the group went': (tab) => (mine.delete('club'), tab.hear({ what: 'deleted' }))
}
for (const [what, way] of Object.entries(ways))
  for (const where of ['in the group', 'in another group'])
    test(`${what}, ${where}: its lines and keys go, another group keeps its own`, async () => {
      const tab = await visit()
      await tab.open('den')
      await tab.open('club')
      if (where === 'in another group') await tab.open('den')
      assert.deepEqual([kept(), kept(den), about() > 0], [ALL, [201, 202], true])
      const others = about(den)
      await way(tab)
      await settle()
      assert.deepEqual([about(), about(den)], [0, others])
    })

test('somebody else leaving changes nothing', async () => {
  const tab = await visit()
  await tab.open()
  const before = about()
  await tab.hear({ what: 'left', who: 'cat', by: 'leave', members: 2 })
  assert.equal(about(), before)
})

test('a group left while nobody was here goes when the own groups are listed', async () => {
  const tab = await visit()
  await tab.open('den')
  await tab.open('club')
  closing.splice(0).forEach((close) => close())
  mine.delete('club')
  const next = await visit()
  assert.deepEqual(kept(), ALL)
  await next.lists.loadMyServers()
  await settle()
  assert.deepEqual([about(), kept(den)], [0, [201, 202]])
})

test('a list that did not come takes nothing off', async () => {
  const tab = await visit()
  await tab.open()
  const before = about()
  listFails = true
  await tab.lists.loadMyServers()
  await settle()
  assert.equal(about(), before)
})

test('a line on its way to the kept ones is not kept once the group is left', async () => {
  const tab = await visit()
  await tab.open()
  const row = await say(11)
  const gate = holdKeeping('word11')
  await tab.says(row)
  assert.equal(gate.reached, true)
  mine.delete('club')
  await tab.hear({ what: 'left', who: 'ann', by: 'leave', members: 2 })
  gate.open()
  await settle()
  assert.equal(about(), 0)
})

test('after coming back every line that is still there opens again', async () => {
  const tab = await visit()
  await tab.open()
  mine.delete('club')
  await tab.hear({ what: 'left', who: 'ann', by: 'leave', members: 2 })
  closing.splice(0).forEach((close) => close())
  mine.add('club')
  without(5)
  const back = await visit()
  await back.open()
  assert.deepEqual([back.ids(), back.shut(), kept()], [ALL.filter((n) => n !== 5), [], ALL.filter((n) => n !== 5)])
})

test('the lines of a channel that went go too', async () => {
  const tab = await visit()
  await tab.open('club', 'clips')
  await tab.open('club', 'general')
  channels.club = ['general']
  await tab.hear({ what: 'unchannel', channel: 'clips', uid: CLIPS })
  assert.deepEqual(kept(), ALL)
})

test('rows kept in the older form go when the group opens, and its lines open all the same', async () => {
  const tab = await visit()
  for (const n of [3, 5, 77]) await tab.cachePut(tab.shield.shieldCacheKey()!, `group:${club.sid}`, { id: n, from: BEN.id, at: n, mid: 'x', inner: textInner(`word${n}`) }, () => true)
  assert.deepEqual(kept(), [3, 5, 77])
  await tab.open()
  assert.deepEqual([tab.ids(), tab.shut(), kept()], [ALL, [], ALL])
})

for (const [what, act] of [['a sign out', (tab: Awaited<ReturnType<typeof visit>>) => tab.auth.logout()], ['a lock', (tab: Awaited<ReturnType<typeof visit>>) => tab.shield.lockShield()]] as const)
  test(`${what} while the chat is asked again for a hole: nothing is written afterwards`, async () => {
    const tab = await visit()
    await tab.open()
    without(7)
    const gate = new Gate()
    answering = (path) => (path.includes('before=') ? gate.pass() : undefined)
    await tab.open()
    assert.equal(gate.reached, true)
    await act(tab)
    await settle()
    gate.open()
    await settle()
    assert.deepEqual([disk.get('cache')!.size, disk.get('groupKeys')!.size], [0, 0])
  })

test('another account signs in while the own groups are asked for: its rows are left alone', async () => {
  const tab = await visit()
  await tab.open()
  const gate = new Gate()
  answering = (path) => (path === '/api/explore' && !gate.reached ? gate.pass() : undefined)
  mine.delete('club')
  void tab.lists.loadMyServers()
  await settle()
  assert.equal(gate.reached, true)
  await tab.auth.logout()
  await settle()
  mine.add('club')
  assert.equal(await tab.auth.login('cat', 'password'), true)
  await until(() => tab.store.get(tab.auth.myIdAtom) === CAT.id, 'cat never came')
  await tab.ready()
  await tab.open()
  assert.deepEqual([tab.shut(), kept()], [[], ALL])
  gate.open()
  await settle()
  assert.deepEqual([tab.shut(), kept()], [[], ALL])
})
