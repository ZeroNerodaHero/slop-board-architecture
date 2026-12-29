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

const { sealDm } = await import('../src/infra/shield/envelope.ts')
const { textInner } = await import('../src/infra/shield/inner.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner } = await import('../src/infra/shield/primitives.ts')

type Row = Record<string, unknown> & { id: number }
type Req = { result?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void }

const disk = new Map<string, Map<string, unknown>>()
const request = (result: unknown, then?: () => void): Req => {
  const req: Req = { result }
  setImmediate(() => {
    req.onsuccess?.()
    then?.()
  })
  return req
}
function transaction() {
  const tx: { oncomplete?: () => void; error: null; objectStore: (name: string) => unknown } = {
    error: null,
    objectStore: (name) => {
      const rows = disk.get(name)!
      const within = ({ lo, hi }: { lo: string; hi: string }) => [...rows.keys()].filter((key) => key >= lo && key <= hi).sort()
      const act = (result: unknown) => request(result, () => setImmediate(() => tx.oncomplete?.()))
      return {
        get: (key: string) => act(rows.get(key)),
        getKey: (key: string) => act(rows.has(key) ? key : undefined),
        put: (value: unknown, key: string) => act(void rows.set(key, value)),
        delete: (key: string) => act(void rows.delete(key)),
        clear: () => act(rows.clear()),
        count: () => act(rows.size),
        getAll: (range: { lo: string; hi: string }) => act(within(range).map((key) => rows.get(key))),
        getAllKeys: (range: { lo: string; hi: string }) => act(within(range))
      }
    }
  }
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
const hear = (frame: Record<string, unknown>) => Port.all.forEach((port) => port.onmessage?.({ data: { kind: 'frame', frame } }))
Object.assign(globalThis, {
  __BUILD__: 'test',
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
const CAT = person('cat', '3')
const DAN = person('dan', '4')

const PAGE = 50
let who = ANN
let mail: Row[] = []
let answers: { friends: boolean; them: Person | null; me: Person | null } = { friends: true, them: BEN, me: null }
let asked: string[] = []
let slowConfig: Promise<void> | null = null
let answering: ((url: string, usual: () => Response) => Promise<Response> | Response) | null = null

const row = async (id: number, from: Person, text: string, reply: number | null = null): Promise<Row> => {
  const to = from === BEN ? who : BEN
  return { id, from: from.name, to: to.name, text: '', at: id * 1000, images: [], reply: null, sealed: (await sealDm(from.signer, to.pub, textInner(text, reply === null ? {} : { reply: { id: reply } }))).wire }
}
const pageOf = (rows: Row[]) =>
  Response.json({
    name: 'ben',
    friends: answers.friends,
    lines: rows,
    shield: { on: true, by: null, at: 1, optin: false, pending: null },
    keys: { me: (answers.me ?? who).wire.kid, them: answers.them?.wire ?? null }
  })

globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://local')
  const path = url.pathname
  if (path === '/api/me') return Response.json({ id: who.id, name: who.name })
  if (path === '/api/login') {
    who = (JSON.parse(String(init.body)) as { name: string }).name === 'cat' ? CAT : ANN
    return Response.json({ id: who.id, name: who.name })
  }
  if (path === '/api/logout') return Response.json(null)
  if (path === '/api/shield/config') await slowConfig
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'local' })
  if (path === '/api/shield/me') return Response.json({ key: who.wire, history: [], logins: 1 })
  if (path.startsWith('/api/shield/keys/history/')) return Response.json([ANN, BEN, CAT].find((p) => p.wire.kid === decodeURIComponent(path.split('/').at(-1)!))!.wire)
  if (path === '/api/dms') return Response.json([{ id: BEN.id, name: 'ben', avatar: null, verified: true, bio: '', presence: 'online', unread: 0, shield_on: true }])
  if (path === '/api/dm/ben/search') return Response.json({ lines: [] })
  if (path === '/api/dm/ben/delete') return new Response(null, { status: 204 })
  if (path === '/api/dm/ben' && init.method === 'POST') {
    const { sealed } = JSON.parse(String(init.body)) as Row
    const said = { id: mail.at(-1)!.id + 1, from: who.name, to: 'ben', text: '', at: Date.now(), images: [], reply: null, sealed }
    mail.push(said)
    return Response.json(said, { status: 201 })
  }
  if (path === '/api/dm/ben' || path === '/api/dm/ben/after') {
    asked.push(path.endsWith('after') ? `after ${url.searchParams.get('id')}` : (url.searchParams.get('before') ?? 'newest'))
    const usual = () => {
      const before = Number(url.searchParams.get('before') ?? Infinity)
      return pageOf(path.endsWith('after') ? mail.filter((r) => r.id > Number(url.searchParams.get('id'))).slice(0, PAGE) : mail.filter((r) => r.id < before).slice(-PAGE))
    }
    return answering ? answering(asked.at(-1)!, usual) : usual()
  }
  return Response.json({})
}) as typeof fetch

let tabs = 0
let closing: (() => void)[] = []
async function visit(opensFirst = false) {
  marks.delete('settings.chatLayout.v1')
  const tag = `?tab=k${++tabs}`
  const src = <T>(file: string) => import(new URL(`../src/infra/${file}${tag}`, import.meta.url).href) as Promise<T>
  const { store } = await src<typeof import('../src/infra/store.ts')>('store.ts')
  const auth = await src<typeof import('../src/infra/atoms/auth-atoms.ts')>('atoms/auth-atoms.ts')
  const state = await src<typeof import('../src/infra/atoms/shield-state.ts')>('atoms/shield-state.ts')
  const dms = await src<typeof import('../src/infra/atoms/dm-atoms.ts')>('atoms/dm-atoms.ts')
  const shield = await src<typeof import('../src/infra/atoms/shield-atoms.ts')>('atoms/shield-atoms.ts')
  const { followLogin } = await src<typeof import('../src/infra/atoms/profile-atoms.ts')>('atoms/profile-atoms.ts')
  const { startEvents } = await src<typeof import('../src/infra/events.ts')>('events.ts')
  closing.push(dms.closeAllDms)
  followLogin()
  store.sub(auth.accountAtom, dms.closeAllDms)
  startEvents()
  await auth.loadMe()
  const ready = async () => {
    await until(() => ['locked', 'ready'].includes(store.get(state.shieldStateAtom)), 'the keys never loaded')
    if (store.get(state.shieldStateAtom) === 'locked') assert.equal(await shield.unlockShield(who.phrase), 'ok')
    await settle()
  }
  if (!opensFirst) await ready()
  await dms.loadDms()
  assert.equal(store.get(dms.dmOpenAtom), false)
  const lines = () => store.get(dms.dmThreadsAtom).ben?.lines ?? []
  const load = async () => {
    store.set(dms.dmActiveAtom, 'ben')
    store.set(dms.dmOpenAtom, true)
    await dms.loadThread('ben')
    await settle()
  }
  return {
    store,
    auth,
    dms,
    shield,
    ready,
    lines,
    load,
    ids: () => lines().map((l) => l.id),
    shut: () => lines().filter((l) => l.lock !== 'ok').map((l) => l.id),
    quote: (id: number) => {
      const reply = lines().find((l) => l.id === id)?.reply
      return reply?.gone ? 'gone' : reply?.waiting ? 'waits' : (reply?.text ?? 'none')
    },
    find: async (words: string) => {
      await dms.searchDm('ben', words)
      await settle()
      return (store.get(dms.dmResultsAtom)?.lines ?? []).map((l) => l.id)
    }
  }
}
const kept = () => [...disk.get('cache')!.keys()].map((key) => Number(key.split(':').at(-1))).sort((a, b) => a - b)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const without = (...ids: number[]) => void (mail = mail.filter((r) => !ids.includes(r.id)))

const TEN = await Promise.all(range(1, 10).map((id) => row(id, id % 2 ? BEN : ANN, `word${id}`, id === 8 ? 5 : null)))
const LONG = await Promise.all(range(1, 160).map((id) => row(id, id % 2 ? BEN : ANN, `word${id}`, id === 155 ? 20 : null)))

beforeEach(async () => {
  Port.all = []
  for (const close of closing.splice(0)) close()
  await settle()
  disk.clear()
  marks.clear()
  who = ANN
  mail = [...TEN]
  answers = { friends: true, them: BEN, me: null }
  asked = []
  answering = null
  slowConfig = null
})
after(() => setTimeout(() => process.exit(), 50).unref())

async function read(upTo = 1) {
  const tab = await visit()
  await tab.load()
  while (tab.ids()[0]! > upTo && (await tab.dms.loadOlderDm('ben'))) await settle()
  await settle()
  assert.deepEqual(tab.shut(), [])
  tab.dms.closeAllDms()
  await settle()
  Port.all = []
  asked = []
}

test('a line that left the chat leaves the kept lines too', async () => {
  await read()
  assert.deepEqual(kept(), range(1, 10))
  without(5)
  const tab = await visit()
  await tab.load()
  assert.deepEqual(tab.ids(), [1, 2, 3, 4, 6, 7, 8, 9, 10])
  assert.equal(tab.quote(8), 'gone')
  assert.deepEqual(await tab.find('word5'), [])
  assert.deepEqual(await tab.find('word6'), [6])
  assert.deepEqual(kept(), [1, 2, 3, 4, 6, 7, 8, 9, 10])
})

const gate = () => {
  let open: () => void = () => undefined
  const passed = new Promise<void>((done) => (open = done))
  return { open, passed }
}

test('its words are not shown while the chat loads', async () => {
  await read()
  without(5)
  const tab = await visit()
  const seen = new Set<string>()
  tab.store.sub(tab.dms.dmThreadsAtom, () => seen.add(tab.quote(8)))
  const late = gate()
  answering = async (url, usual) => {
    if (url !== 'newest') await late.passed
    return usual()
  }
  await tab.load()
  assert.deepEqual(tab.shut(), [])
  assert.equal(tab.quote(8), 'waits')
  late.open()
  await settle()
  assert.equal(tab.quote(8), 'gone')
  assert.deepEqual([...seen].filter((shown) => shown.includes('word')), [])
})

for (const [what, ids] of [['the first line', [1]], ['the last line', [10]], ['some lines in a row', [3, 4, 5, 6, 7]], ['every line', range(1, 10)]] as const)
  test(`the kept lines follow the chat: ${what}`, async () => {
    await read()
    without(...ids)
    const tab = await visit()
    await tab.load()
    assert.deepEqual(kept(), mail.map((r) => r.id))
    assert.ok(asked.length <= 4, asked.join())
  })

test('the kept lines follow the chat when the keys come after the page', async () => {
  await read()
  without(5)
  const late = gate()
  slowConfig = late.passed
  const tab = await visit(true)
  await tab.load()
  assert.deepEqual(kept(), range(1, 10))
  late.open()
  await tab.ready()
  assert.equal(tab.quote(8), 'gone')
  assert.deepEqual(kept(), [1, 2, 3, 4, 6, 7, 8, 9, 10])
})

test('the kept lines follow an older page once it is read', async () => {
  mail = [...LONG]
  await read()
  without(20)
  const tab = await visit()
  await tab.load()
  assert.deepEqual(kept(), range(1, 160))
  while (tab.ids()[0]! > 20) {
    await tab.dms.loadOlderDm('ben')
    await settle()
  }
  assert.equal(tab.quote(155), 'gone')
  assert.deepEqual(await tab.find('word20'), [])
  assert.deepEqual(kept(), range(1, 160).filter((id) => id !== 20))
})

test('a found line that left the chat goes when it is opened', async () => {
  mail = [...LONG]
  await read()
  without(20)
  const tab = await visit()
  await tab.load()
  assert.deepEqual(await tab.find('word20'), [20])
  assert.equal(await tab.dms.openDmLine('ben', 20), false)
  await settle()
  assert.deepEqual(tab.store.get(tab.dms.dmResultsAtom)?.lines, [])
  assert.deepEqual(kept(), range(1, 160).filter((id) => id !== 20))
})

test('the kept lines follow the chat with somebody who is no friend any more', async () => {
  await read()
  without(5)
  answers.friends = false
  answers.them = null
  const tab = await visit()
  await tab.load()
  assert.deepEqual(kept(), [1, 2, 3, 4, 6, 7, 8, 9, 10])
})

test('a page cut off at its limit leaves the older lines alone', async () => {
  mail = [...LONG]
  await read()
  const tab = await visit()
  await tab.load()
  assert.deepEqual(asked, ['newest'])
  assert.equal(tab.quote(155), 'word20')
  assert.deepEqual(kept(), range(1, 160))
})

test('a jump into the middle leaves the lines around it alone', async () => {
  mail = [...LONG]
  await read()
  const tab = await visit()
  await tab.load()
  assert.equal(await tab.dms.openDmLine('ben', 60), true)
  await settle()
  assert.deepEqual([tab.ids()[0], tab.ids().at(-1)], [11, 110])
  assert.deepEqual(asked, ['newest', '61', 'after 60'])
  assert.deepEqual(kept(), range(1, 160))
  without(70, 5, 150)
  assert.equal(await tab.dms.openDmLine('ben', 71), true)
  tab.dms.closeAllDms()
  await tab.dms.loadDms()
  await tab.load()
  await tab.dms.openDmLine('ben', 60)
  await settle()
  assert.deepEqual(kept(), range(1, 160).filter((id) => id !== 70 && id !== 150))
})

test('a line that comes to another tab while the page is read stays', async () => {
  await read()
  const other = await visit()
  await other.load()
  const tab = await visit()
  const said = await row(11, BEN, 'word11')
  answering = async (url, usual) => {
    const early = usual()
    if (url !== 'newest' || mail.length > 10) return early
    mail.push(said)
    Port.all[0]!.onmessage?.({ data: { kind: 'frame', frame: { type: 'dm', from_id: BEN.id, ...said } } })
    await until(() => kept().includes(11), 'the other tab never kept it')
    return early
  }
  await tab.load()
  assert.deepEqual(tab.ids(), range(1, 10))
  assert.ok(asked.includes('12'), asked.join())
  assert.deepEqual(kept(), range(1, 11))
  hear({ type: 'dm', from_id: BEN.id, ...said })
  await settle()
  assert.deepEqual(tab.ids(), range(1, 11))
})

test('a message sent while the page is read stays', async () => {
  await read()
  const tab = await visit()
  await tab.load()
  answering = async (url, usual) => {
    const early = usual()
    if (url !== 'newest') return early
    answering = null
    assert.equal(await tab.dms.sendDm('ben', 'word11'), null)
    await until(() => kept().includes(11), 'it was never kept')
    return early
  }
  tab.store.set(tab.dms.dmThreadsAtom, { ben: { ...tab.store.get(tab.dms.dmThreadsAtom).ben!, loaded: false, seam: 10 } })
  await tab.load()
  assert.deepEqual(tab.ids(), range(1, 11))
  assert.deepEqual(kept(), range(1, 11))
})

test('an answer to a line that the page missed gets its words', async () => {
  await read()
  const tab = await visit()
  mail = mail.filter((r) => r.id !== 5)
  answering = (url, usual) => {
    const early = usual()
    if (mail.length < 10) mail = [...TEN]
    return early
  }
  await tab.load()
  assert.equal(tab.quote(8), 'word5')
  assert.deepEqual(kept(), range(1, 10))
})

test('a line that cannot be opened stays', async () => {
  await read()
  const { sealed } = await row(5, CAT, 'other')
  mail = mail.map((r) => (r.id === 5 ? { ...r, sealed } : r))
  const tab = await visit()
  await tab.load()
  assert.deepEqual(tab.shut(), [5])
  assert.deepEqual(asked, ['newest'])
  assert.deepEqual(kept(), range(1, 10))
})

test('times out of order change nothing', async () => {
  mail = mail.map((r) => ({ ...r, at: 100_000 - r.id }))
  await read()
  const tab = await visit()
  await tab.load()
  assert.deepEqual(asked, ['newest'])
  assert.deepEqual(kept(), range(1, 10))
})

const bad: Record<string, () => Response> = {
  'is refused': () => Response.json({ error: 'no' }, { status: 503 }),
  'is cut off': () => new Response('{"name":"ben","lines":['),
  'has no lines': () => Response.json({ name: 'ben', friends: true, keys: { me: ANN.wire.kid, them: BEN.wire } }),
  'is for another account': () => Response.json({ name: 'ben', friends: true, lines: [], keys: { me: CAT.wire.kid, them: BEN.wire } }),
  'is about somebody else': () => Response.json({ name: 'ben', friends: true, lines: [], keys: { me: ANN.wire.kid, them: DAN.wire } }),
  'names nobody': () => Response.json({ name: 'ben', friends: true, lines: [] })
}
for (const [how, answer] of Object.entries(bad))
  test(`nothing goes when the second answer ${how}`, async () => {
    await read()
    without(5)
    answering = (url, usual) => (url === 'newest' ? usual() : answer())
    const tab = await visit()
    await tab.load()
    assert.ok(asked.length > 1)
    assert.deepEqual(kept(), range(1, 10))
    assert.deepEqual(tab.ids(), mail.map((r) => r.id))
    answering = null
    tab.dms.closeAllDms()
    await tab.dms.loadDms()
    await tab.load()
    assert.equal(tab.quote(8), 'gone')
    assert.deepEqual(kept(), mail.map((r) => r.id))
  })

for (const how of ['a lock', 'a sign out', 'another account'])
  test(`a second answer after ${how} changes nothing`, async () => {
    await read()
    without(5)
    const held = gate()
    let reached = false
    answering = async (url, usual) => {
      if (url === 'newest') return usual()
      const early = usual()
      reached = true
      await held.passed
      return early
    }
    const tab = await visit()
    await tab.load()
    await until(() => reached, 'it never asked again')
    if (how === 'a lock') await tab.shield.lockShield()
    else await tab.auth.logout()
    await settle()
    answering = null
    if (how === 'another account') {
      who = CAT
      mail = [await row(4, BEN, 'cat4'), await row(5, BEN, 'cat5')]
      assert.equal(await tab.auth.login('cat', 'password'), true)
      await tab.ready()
      await tab.dms.loadDms()
      await tab.load()
    }
    const before = [kept(), tab.ids()]
    assert.deepEqual(before[0], how === 'another account' ? [4, 5] : [])
    held.open()
    await settle()
    assert.deepEqual([kept(), tab.ids()], before)
  })
