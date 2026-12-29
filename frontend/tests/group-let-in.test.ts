import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, test } from 'node:test'
import { settle, slowKeys, until } from './quiet.ts'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (/\/ChatEmbeds\.tsx/.test(url)) return { format: 'module', source: 'export const embedOf = () => null', shortCircuit: true }
    return next(url, context)
  }
})
await import('./alias.ts')

const { checkGroup, epochOf, epochWire, wrapOf, wrapWire } = await import('../src/infra/shield/group-check.ts')
const { createEpoch, openWrap, wrapTo } = await import('../src/infra/shield/group-keys.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner, wrapKey } = await import('../src/infra/shield/primitives.ts')
const { sealGroup } = await import('../src/infra/shield/envelope.ts')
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
const heard = new EventTarget()
const kept = new Map<string, string>()
const disk = new Map<string, Map<string, unknown>>()
let steps: { at: number; gate: Gate; asked: number; all: number } | null = null
const step = (request = false) => {
  if (!steps) return null
  if (request) steps.asked++
  return ++steps.all === steps.at ? steps.gate.pass() : null
}
const answer = <T>(result: T, tx: { oncomplete: (() => void) | null }) => {
  const request = { result, onsuccess: null as (() => void) | null }
  const say = () =>
    setImmediate(() => {
      request.onsuccess?.()
      setImmediate(() => tx.oncomplete?.())
    })
  const held = step()
  if (held) void held.then(say)
  else say()
  return request
}
const database = {
  version: 1,
  get objectStoreNames() {
    return Object.assign([...disk.keys()], { contains: (name: string) => disk.has(name) })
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
          put: (value: unknown, key: string) => answer(void rows.set(key, value), tx),
          delete: (key: string) => answer(void rows.delete(key), tx),
          clear: () => answer(rows.clear(), tx),
          count: () => answer(rows.size, tx),
          getAll: ({ lo, hi }: { lo: string; hi: string }) => answer([...rows].filter(([key]) => key >= lo && key <= hi).map(([, row]) => row), tx)
        }
      }
    }
    return tx
  }
}
let topics: string[] = []
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
  }
}
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  SharedWorker: class {
    port = port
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

const person = (name: string, digit: string) => {
  const id = `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`
  const phrase = newPhrase()
  const keys = derive(phrase, id)
  const pub = publicOf(keys, id, 1)
  return { name, id, phrase, signer: rawSigner(keys, id), pub, wire: toWire(pub) }
}
const ANN = person('ann', '1')
const BEN = person('ben', '2')
const CAT = person('cat', '5')
const DAN = person('dan', '6')
const GENERAL = '44444444-4444-4444-8444-444444444444'
type Person = typeof ANN

const everybody = [ANN, BEN, CAT]
const groupOf = async (sid: string) => {
  const { K, epoch } = await createEpoch(BEN.signer, sid, 1, 'create', everybody.map((one) => one.id), null)
  return { sid, K: Uint8Array.from(K), epoch, wrap: wrapWire(await wrapTo(BEN.signer, ANN.pub, sid, 1, K)) }
}
const club = await groupOf('33333333-3333-4333-8333-333333333333')
const den = await groupOf('88888888-8888-4888-8888-888888888888')
const groups: Record<string, typeof club> = { club, den }
const strangers = await Promise.all(
  ['7', '9', 'a', 'b', 'c', 'd', 'e'].map(async (digit) => {
    const one = person(`p${digit}`, digit)
    return { ...one, wrap: wrapWire(await wrapTo(one.signer, ANN.pub, club.sid, 1, club.K)) }
  })
)
const again = (one: Person): Person => {
  const phrase = newPhrase()
  const keys = derive(phrase, one.id)
  const pub = publicOf(keys, one.id, 1)
  return { ...one, phrase, signer: rawSigner(keys, one.id), pub, wire: toWire(pub) }
}
const ANN_1 = again(ANN)
const ANN_2 = again(ANN)
const ANN_3 = again(ANN)
const everyone: Person[] = [...everybody, DAN, ...strangers, ANN_1, ANN_2]

type Shown = { epochs: Row[]; my_wraps: Row[]; lines: Row[] }
let shown: Shown | null = null

let cookie: Person | null = ANN
let pending: Person[] = []
let rotating = false
let denToo = false
let claiming: Gate | null = null
let flipping: Gate | null = null
let taking: Gate | null = null
let showing: Gate | null = null
let nothing = false
let refused = false
let claims: string[] = []
let turnedIn: string[] = []
let flips: Row[] = []
let flipSays: [Row, number] | null = null
let theirs: (typeof strangers)[number] | null = null
let answering: Gate | null = null
let historyFails = false
let silent = new Map<string, number>()
let silence: () => Response = () => Response.json({ error: 'broke' }, { status: 500 })
let asked: string[] = []
let moved = false
let given: Row[] = []
let turned: Row[] = []
let left: string[] = []
const member = (one: Person) => ({ name: one.name, id: one.id, kid: one.wire.kid })
const shieldOf = (sid: string) => ({ id: sid, epoch: 1, rotate_since: (sid === club.sid ? rotating : denToo) ? 1 : null, keeper: true, keepers: [], pending_count: 0 })
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const path = decodeURIComponent(new URL(String(input), 'http://local').pathname)
  const who = cookie
  await step(true)
  const body = () => JSON.parse(String(init.body)) as Row
  if (path === '/api/me') return Response.json({ id: who?.id ?? null, name: who?.name ?? null })
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: true, groups: true, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'local' })
  if (path === '/api/shield/me') return Response.json({ key: who?.wire ?? null, history: [], logins: 1 })
  if (path.startsWith('/api/shield/keys/')) {
    const named = everyone.find((one) => path === `/api/shield/keys/${one.name}`)
    await answering?.pass()
    if (named) return Response.json(named.wire)
    if (historyFails) return Response.json({ error: 'broke' }, { status: 500 })
    const kid = path.split('/').at(-1)!
    asked.push(kid)
    const times = silent.get(kid) ?? 0
    if (times > 0) {
      silent.set(kid, times - 1)
      return silence()
    }
    const found = everyone.find((one) => one.wire.kid === kid)
    return found ? Response.json(found.wire) : Response.json({ error: 'not found' }, { status: 404 })
  }
  const [, name, rest] = /^\/api\/groups\/(\w+)(.*)$/.exec(path) ?? []
  const group = groups[name ?? '']
  if (!name || !group) return Response.json({})
  if (rest === '')
    return Response.json({
      name, badge: name, color: '#f2cc60', about: '', members: 3, mine: !!who, public: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: { appearance: false, roles: false, channels: false, kick: false, ban: false }, roles: [], roster: [], roster_next: null, holders: {},
      channels: [{ name: 'general', uid: GENERAL, about: '', home: true, can_delete: false }],
      shield: who ? shieldOf(group.sid) : null
    })
  if (init.method === 'POST' && rest === '/shield') {
    flips.push(body())
    await flipping?.pass()
    return flipSays ? Response.json(flipSays[0], { status: flipSays[1] }) : Response.json({ shield_id: body().shield_id, epoch: 1 })
  }
  if (rest === '/shield') {
    const none = nothing
    nothing = false
    await showing?.pass()
    if (shown && group === club)
      return Response.json({
        shield_id: group.sid, epoch: shown.epochs.length, rotate_since: null, epochs: shown.epochs, my_wraps: shown.my_wraps,
        keepers: [], owners: ['ben'], keeper: false, members: everybody.map(member), pending: [], awaiting_keys: []
      })
    return Response.json({
      shield_id: group.sid, epoch: 1, rotate_since: none ? null : shieldOf(group.sid).rotate_since, epochs: [epochWire(group.epoch)], my_wraps: [(group === club && theirs?.wrap) || group.wrap],
      keepers: [], owners: ['ben'], keeper: true, members: everybody.map(member), pending: group === club ? pending.map(member) : [], awaiting_keys: []
    })
  }
  if (rest === '/shield/keys') return Response.json(everybody.map((one) => one.wire))
  if (rest?.endsWith('/claim')) {
    claims.push(name)
    await claiming?.pass()
    return Response.json({ granted: true, lease_ms: 1000 })
  }
  if (init.method === 'POST' && rest?.includes('/epoch')) {
    await taking?.pass()
    if (refused) return Response.json({ error: 'stale epoch', epoch: 1 }, { status: 409 })
    turned.push(body())
    turnedIn.push(name)
    if (group === club) rotating = false
    else denToo = false
    return Response.json({ epoch: 2 })
  }
  if (rest === '/shield/wraps' || rest?.endsWith('/approve')) {
    given.push(...(body().wraps as Row[]))
    return Response.json({})
  }
  if (init.method === 'POST' && rest?.endsWith('/sealed')) {
    left.push(name)
    if (group === club && moved) {
      await answering?.pass()
      return Response.json({ error: 'stale epoch', epoch: 2 }, { status: 409 })
    }
    return Response.json({ error: 'kept' }, { status: 400 })
  }
  if (rest?.endsWith('/sealed')) return Response.json({ lines: (group === club && shown?.lines) || [], next: null })
  if (rest === '/messages') return Response.json({ general: [] })
  return Response.json({})
}) as typeof fetch

const RETRIES = [5_000, 10_000, 20_000, 40_000, 80_000]
let waits: number[] | null = null
const retries = new Map<unknown, () => void>()
const later = globalThis.setTimeout
const forget = globalThis.clearTimeout
globalThis.setTimeout = ((run: () => void, ms = 0, ...args: []) => {
  if (!waits || !RETRIES.includes(ms) || !new Error().stack?.includes('/group-crypto.ts')) return later(run, ms, ...args)
  waits.push(ms)
  const timer = later(() => undefined)
  retries.set(timer, run)
  return timer
}) as typeof setTimeout
globalThis.clearTimeout = ((timer) => {
  retries.delete(timer)
  forget(timer)
}) as typeof clearTimeout
const waitOver = () => {
  const due = [...retries.values()]
  retries.clear()
  for (const run of due) run()
}

let keying: Gate | null = null
let skip = 0
const importKey = crypto.subtle.importKey.bind(crypto.subtle) as (...args: unknown[]) => Promise<CryptoKey>
Object.assign(crypto.subtle, {
  importKey: async (...args: unknown[]) => {
    const key = importKey(...args)
    if (keying && args[2] === 'AES-KW' && (args[4] as string[]).includes('wrapKey') && skip-- === 0) await keying.pass()
    return key
  }
})
const subtle = crypto.subtle as unknown as Record<string, (...asked: unknown[]) => Promise<unknown>>
for (const name of ['decrypt', 'encrypt', 'importKey', 'unwrapKey']) {
  const real = subtle[name]!.bind(crypto.subtle)
  subtle[name] = async (...asked) => {
    await step()
    return real(...asked)
  }
}
let copies: Uint8Array[] | null = null
const copyOf = Uint8Array.from.bind(Uint8Array) as (from: Iterable<number>) => Uint8Array<ArrayBuffer>
Object.assign(Uint8Array, {
  from: (from: Iterable<number>) => {
    const copy = copyOf(from)
    copies?.push(copy)
    return copy
  }
})
const matches = (bytes: Uint8Array | null | undefined, K: Uint8Array) => !!bytes && Buffer.compare(bytes, K) === 0
const keysHeld = () => (copies ?? []).filter((copy) => matches(copy, club.K)).length

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { askWhoAfresh, loadMe } = await import('../src/infra/atoms/auth-atoms.ts')
const { shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
const { lockShield, unlockShield } = await import('../src/infra/atoms/shield-atoms.ts')
const { groupKeysAtom } = await import('../src/infra/atoms/shield-group-atoms.ts')
const { approve, flip, load, rotateSoon, send, wrapPendingSoon } = await import('../src/infra/shield/group-crypto.ts')
const { store } = await import('../src/infra/store.ts')

const show = (group: string) => {
  leaveRoom()
  enterRoom(group)
  serverChat(group).showChannel('general')
}
const ready = (group: string) => until(() => store.get(groupKeysAtom)?.group === group && store.get(groupKeysAtom)?.state === 'ready', `${group} never opened`)
const say = (group: string) => send(group, 'general', 'hi', null, { pictures: [], video: null, voice: null } as never, 'k', 'ann')
const become = async (who: Person | null) => {
  cookie = who
  leaveRoom()
  await askWhoAfresh()
}
const lockElsewhere = () => {
  kept.set('shield-lock', `locked ${Date.now()}.other`)
}

const random = Math.random
startEvents()
await loadMe()
port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
port.onmessage?.({ data: { kind: 'frame', frame: { type: 'subbed', rev: 1, topics, refused: [], evicted: [] } } })

beforeEach(async () => {
  await become(ANN)
  await until(() => ['locked', 'ready'].includes(store.get(shieldStateAtom)), 'the keys never loaded')
  if (store.get(shieldStateAtom) === 'locked') assert.equal(await unlockShield(ANN.phrase), 'ok')
  show('club')
  await ready('club')
  await settle()
  Math.random = () => 0
  given = []
  turned = []
  turnedIn = []
  claims = []
  flips = []
  left = []
})
afterEach(async () => {
  rotating = denToo = false
  answering?.open()
  keying?.open()
  claiming?.open()
  flipping?.open()
  taking?.open()
  showing?.open()
  steps?.gate.open()
  steps = null
  await settle()
  answering = keying = claiming = flipping = taking = showing = theirs = copies = null
  historyFails = moved = nothing = refused = false
  silent = new Map()
  slowKeys(0)
  retries.clear()
  waits = null
  shown = null
  flipSays = null
  pending = []
  skip = 0
  Math.random = random
})
after(() => setTimeout(() => process.exit(), 50).unref())

const goes: [string, () => unknown][] = [
  ['way 1', () => undefined],
  ['way 2', () => leaveRoom()],
  ['way 3', () => (show('den'), ready('den'))],
  ['way 4', () => load('club')]
]
const stops: [string, () => unknown][] = [
  ['stop 1', () => lockShield()],
  ['stop 2', () => lockElsewhere()],
  ['stop 3', async () => (leaveRoom(), await settle(), await lockShield())],
  ['stop 4', async () => (await lockShield(), assert.equal(await unlockShield(ANN.phrase), 'ok'))]
]
const leaves: [string, () => unknown] = ['stop 5', () => become(null)]

const opensFor = async (one: Person) => {
  const roster = [...everybody, one].map((each) => each.id)
  const states = await Promise.all(
    given
      .filter((wrap) => wrap.user === one.id)
      .map(async (wire) => {
        const K = await openWrap(one.signer, wrapOf(club.sid, wire as never)!, ANN.pub)
        return (await checkGroup({ shieldId: club.sid, epochs: [club.epoch], opened: new Map([[1, K!]]), creatorKey: () => BEN.pub, members: null, roster })).state
      })
  )
  return [...new Set(states)].join()
}

const letIn = async (act: () => unknown) => {
  const gate = (answering = new Gate())
  copies = []
  const done = approve('club', 'dan', DAN.wire.kid)
  await until(() => gate.reached, 'never asked')
  await act()
  await settle()
  const held = keysHeld()
  gate.open()
  const said = await done
  return { said, held }
}

for (const [what, act] of goes)
  test(`let in, ${what}`, async () => {
    const { said } = await letIn(act)
    assert.deepEqual([said, await opensFor(DAN)], [null, 'ok'])
  })

for (const [what, act] of [...stops, leaves])
  test(`let in, ${what}`, async () => {
    const { said } = await letIn(act)
    assert.deepEqual([said, given], [act === leaves[1] ? null : 'unlock private messages first', []])
  })

for (const [what, act] of [stops[0]!, stops[2]!, leaves])
  test(`let in, tidy, ${what}`, async () => {
    assert.equal((await letIn(act)).held, 0)
  })

test('let in, tidy at the end', async () => {
  await letIn(() => leaveRoom())
  assert.equal(keysHeld(), 0)
})

const waiting = [...strangers]
const giveWaiting = async (act: () => unknown) => {
  const one = waiting.shift()!
  pending = [one]
  const gate = (answering = new Gate())
  wrapPendingSoon('club')
  await until(() => gate.reached, 'never looked')
  await act()
  await settle()
  gate.open()
  return one
}
for (const [what, act] of goes)
  test(`waiting, ${what}`, async () => {
    const one = await giveWaiting(act)
    await until(() => given.length > 0, 'never given')
    await settle()
    assert.equal(await opensFor(one), 'ok')
  })

test('waiting, stop 1', async () => {
  await giveWaiting(() => lockShield())
  await settle()
  assert.deepEqual(given, [])
})

const change = async (act: () => unknown, after: number) => {
  leaveRoom()
  await settle()
  rotating = true
  skip = after
  copies = []
  const gate = (keying = new Gate())
  show('club')
  await until(() => gate.reached, 'never changed')
  await act()
  await settle()
  gate.open()
}
const linesOpen = async () => {
  const { epoch, wraps } = turned[0] as { epoch: never; wraps: Row[] }
  const next = epochOf(club.sid, epoch)!
  const K = await openWrap(BEN.signer, wrapOf(club.sid, wraps.find((wrap) => wrap.user === BEN.id) as never)!, ANN.pub)
  const checked = await checkGroup({ shieldId: club.sid, epochs: [club.epoch, next], opened: new Map([[2, K!]]), creatorKey: (e) => (e.epoch === 1 ? BEN.pub : ANN.pub), members: null })
  return checked.state === 'ok' && matches(checked.keys.get(1), club.K)
}
for (const [step, after] of [['first', 0], ['last', 3]] as const) {
  for (const [what, act] of goes)
    test(`new keys, ${step} step, ${what}`, async () => {
      await change(act, after)
      await until(() => turned.length > 0, 'never sent')
      assert.equal(await linesOpen(), true)
    })

  test(`new keys, ${step} step, stop 1`, async () => {
    await change(async () => (await lockShield(), await settle(), assert.equal(keysHeld(), 0)), after)
    await settle()
    assert.deepEqual(turned, [])
  })
}

test('two groups, new keys', async () => {
  await change(goes[2]![1], 0)
  await until(() => turned.length > 0, 'never sent')
  await settle()
  assert.deepEqual([await say('den'), await say('club')], ['kept', 'loading keys…'])
})

const claimed = async (act: () => unknown) => {
  leaveRoom()
  await settle()
  rotating = true
  const gate = (claiming = new Gate())
  show('club')
  await until(() => gate.reached, 'never claimed')
  claiming = null
  await act()
  await settle()
  gate.open()
}
const rest = async () => {
  for (let i = 0; i < 3; i++) {
    await settle()
    await new Promise((done) => setTimeout(done, 20))
  }
}

test('new keys, claim, stop 4', async () => {
  await claimed(stops[3]![1])
  await until(() => turned.length > 0, 'never sent')
  await rest()
  assert.deepEqual([turnedIn, await linesOpen()], [['club'], true])
})

test('new keys, claim, stop 4, still opening', async () => {
  const shown = new Gate()
  await claimed(async () => {
    showing = shown
    await stops[3]![1]()
    await until(() => shown.reached, 'never opened')
  })
  await settle()
  showing = null
  shown.open()
  await until(() => turned.length > 0, 'never sent')
  await rest()
  assert.deepEqual([turnedIn, await linesOpen()], [['club'], true])
})

test('new keys, not taken, stop 4, still opening', async () => {
  refused = true
  const gate = (taking = new Gate())
  await claimed(() => undefined)
  await until(() => gate.reached, 'never sent')
  taking = null
  const shown = (showing = new Gate())
  await stops[3]![1]()
  await until(() => shown.reached, 'never opened')
  gate.open()
  await settle()
  refused = false
  showing = null
  shown.open()
  await until(() => turned.length > 0, 'never sent')
  await rest()
  assert.deepEqual([turnedIn, await linesOpen()], [['club'], true])
})

test('new keys, claim, stop 1', async () => {
  await claimed(stops[0]![1])
  await rest()
  assert.deepEqual([claims, turned], [['club'], []])
})

test('new keys, nothing to do', async () => {
  await claimed(() => (nothing = true))
  await rest()
  assert.deepEqual([claims, turned], [['club'], []])
})

test('new keys, not taken', async () => {
  refused = true
  await claimed(() => undefined)
  await until(() => claims.length === 3, 'never tried again')
  await rest()
  assert.deepEqual([claims.length, turned], [3, []])
})

test('new keys, asked for twice', async () => {
  await claimed(() => {
    nothing = true
    rotateSoon('club', 'leave')
    rotateSoon('club', 'ban')
  })
  await until(() => turned.length > 0, 'never sent')
  await rest()
  assert.deepEqual([turnedIn, (turned[0]!.epoch as Row).reason], [['club'], 'ban'])
})

test('two groups, both new keys', async () => {
  denToo = true
  await claimed(() => (show('den'), ready('den')))
  await until(() => turnedIn.includes('den'), 'never sent')
  await rest()
  assert.deepEqual(turnedIn, ['den'])
  show('club')
  await until(() => turnedIn.includes('club'), 'never sent')
  await rest()
  assert.deepEqual(turnedIn, ['den', 'club'])
})

test('two groups, both new keys, last step', async () => {
  denToo = true
  await change(() => (show('den'), ready('den')), 3)
  await until(() => turnedIn.length === 2, 'never sent')
  await rest()
  assert.deepEqual(turnedIn, ['club', 'den'])
})

const keysKept = () => [...(disk.get('groupKeys')?.keys() ?? [])].filter((key) => !Object.values(groups).some(({ sid }) => key.startsWith(sid)))
const toPrivate = async (act: () => unknown, sent: boolean) => {
  const gate = new Gate()
  if (sent) flipping = gate
  else keying = gate
  const before = keysKept().length
  const done = flip('club', [])
  await until(() => gate.reached, 'never began')
  await act()
  await settle()
  gate.open()
  const said = await done
  await settle()
  return [said, flips.length, keysKept().length - before]
}

for (const [what, act] of stops)
  test(`to private, before, ${what}`, async () => {
    assert.deepEqual(await toPrivate(act, false), ['unlock private messages first', 0, 0])
  })

for (const [what, act] of stops)
  test(`to private, after, ${what}`, async () => {
    assert.deepEqual(await toPrivate(act, true), [null, 1, 0])
  })

for (const sent of [false, true]) {
  test(`to private, ${sent ? 'after' : 'before'}, way 1`, async () => {
    assert.deepEqual(await toPrivate(() => undefined, sent), [null, 1, 1])
  })

  test(`to private, ${sent ? 'after' : 'before'}, stop 5`, async () => {
    assert.deepEqual((await toPrivate(leaves[1], sent)).slice(0, 2), [null, sent ? 1 : 0])
  })
}

test('to private, not taken, stop 1', async () => {
  flipSays = [{ error: 'broke' }, 500]
  assert.deepEqual(await toPrivate(stops[0]![1], true), ['broke', 1, 0])
})

test('to private, one more, way 1', async () => {
  flipSays = [{ error: 'members changed', missing: ['dan'] }, 409]
  assert.deepEqual(await toPrivate(() => undefined, true), ['members changed. try again', 3, 0])
  assert.equal((flips[1]!.wraps as Row[]).some((wrap) => wrap.user === DAN.id), true)
})

for (const [what, act, name] of [...stops, leaves].flatMap(([what, act]) => [[what, act, 'dan'], [what, act, 'nobody']] as const))
  test(`to private, one more, ${name}, ${what}`, async () => {
    flipSays = [{ error: 'members changed', missing: [name] }, 409]
    const gate = (answering = new Gate())
    const done = flip('club', [])
    await until(() => gate.reached, 'never asked')
    await act()
    await settle()
    gate.open()
    assert.deepEqual([await done, flips.length], [act === leaves[1] ? null : 'unlock private messages first', 1])
  })

for (const [what, act] of [stops[0]!, stops[2]!, leaves])
  test(`to private, tidy, ${what}`, async () => {
    const made: Uint8Array[] = []
    const fill = crypto.getRandomValues.bind(crypto)
    crypto.getRandomValues = (<T extends Uint8Array>(bytes: T) => {
      if (bytes.length === 32) made.push(bytes)
      return fill(bytes as never)
    }) as never
    let held = -1
    try {
      await toPrivate(async () => (await act(), await settle(), (held = made.filter((bytes) => bytes.some((one) => one !== 0)).length)), true)
    } finally {
      crypto.getRandomValues = fill as never
    }
    assert.deepEqual([made.length > 0, held], [true, 0])
  })

test('two groups, a line', async () => {
  moved = true
  const gate = (answering = new Gate())
  const said = say('club')
  await until(() => gate.reached, 'never sent')
  show('den')
  await ready('den')
  gate.open()
  assert.equal(await said, 'loading keys…')
  assert.deepEqual([await say('den'), left], ['kept', ['club', 'den']])
})

test('two groups, opening', async () => {
  leaveRoom()
  theirs = strangers.at(-1)!
  historyFails = true
  const gate = (answering = new Gate())
  show('club')
  await until(() => gate.reached, 'never looked')
  show('den')
  await ready('den')
  await settle()
  gate.open()
  await settle()
  assert.deepEqual([store.get(groupKeysAtom)?.state, await say('den')], ['ready', 'kept'])
})

test('wrapping', async () => {
  await assert.rejects(wrapKey(club.K, new Uint8Array(32)))
  await assert.doesNotReject(wrapKey(club.K, den.K))
})

const keysOf = async (count: number, sid = club.sid, first?: Uint8Array) => {
  const out: { K: Uint8Array; wire: Row }[] = []
  for (let n = 1; n <= count; n++) {
    const { K, epoch } = await createEpoch(BEN.signer, sid, n, n === 1 ? 'create' : 'remove', everybody.map((one) => one.id), out.at(-1)?.K ?? null, n === 1 ? first : undefined)
    out.push({ K: Uint8Array.from(K), wire: epochWire(epoch) as Row })
  }
  return out
}
const three = await keysOf(3, club.sid, club.K)
const others = await keysOf(3)
const copy = async (n: number, to: Person, K = three[n - 1]!.K) => wrapWire(await wrapTo(BEN.signer, to.pub, club.sid, n, K)) as Row
const written = await Promise.all(
  three.flatMap(({ K }, i) =>
    [BEN, ANN_1].map(async (one, j) => {
      const { wire } = await sealGroup(one.signer, { sid: club.sid, cid: GENERAL, epoch: i + 1, K }, textInner(`line ${i * 2 + j + 1}`))
      return { id: `s${i * 2 + j + 1}`, from: one.name, from_id: one.id, verified: false, groups: [], avatar: null, at: 1767225600000 + i * 2 + j, sealed: wire, reactions: [], channel: 'general' }
    })
  )
)
const begin = async (count: number, my_wraps: Row[], over: Partial<Shown> = {}) => {
  leaveRoom()
  await settle()
  disk.get('groupKeys')?.clear()
  disk.get('cache')?.clear()
  for (const { id } of store.get(serverChat('club').linesAtom)) serverChat('club').removeLine(id, 'general')
  shown = { epochs: three.slice(0, count).map(({ wire }) => wire), my_wraps, lines: written.slice(0, count * 2), ...over }
  show('club')
}
const opens = async (...setting: Parameters<typeof begin>) => {
  await begin(...setting)
  return seen()
}
const seen = async () => {
  await until(() => !['loading', undefined].includes(store.get(groupKeysAtom)?.state), 'never opened')
  await rest()
  const lines = store.get(serverChat('club').linesAtom)
  return [store.get(groupKeysAtom)?.state, lines.filter((line, i) => line.lock === 'ok' && line.text === `line ${i + 1}`).length, lines.length]
}
const flipped = (text: unknown) => (String(text)[0] === 'A' ? 'B' : 'A') + String(text).slice(1)

test('new phrase, opens', async () => {
  assert.deepEqual(await opens(2, [await copy(1, ANN_1), await copy(2, ANN)]), ['ready', 4, 4])
})

test('new phrase, twice, opens', async () => {
  assert.deepEqual(await opens(3, [await copy(1, ANN_1), await copy(2, ANN_2), await copy(3, ANN)]), ['ready', 6, 6])
})

test('new phrase, waits, then opens', async () => {
  const before = [await copy(1, ANN_1), await copy(2, ANN_1)]
  assert.deepEqual(await opens(2, before), ['awaiting', 0, 4])
  assert.equal(await say('club'), 'awaiting keys')
  shown!.my_wraps = [before[0]!, await copy(2, ANN)]
  await load('club')
  assert.deepEqual(await seen(), ['ready', 4, 4])
})

test('new phrase, the last ones wait', async () => {
  assert.deepEqual(await opens(3, [await copy(1, ANN_1), await copy(2, ANN), await copy(3, ANN_1)]), ['awaiting', 4, 6])
  assert.equal(await say('club'), 'awaiting keys')
})

const refusals: [string, () => Promise<[number, Row[], Partial<Shown>?]>][] = [
  ['1', async () => [2, [await copy(1, ANN_1), { ...(await copy(2, ANN)), w: (await copy(2, ANN_1)).w }]]],
  ['2', async () => [2, [await copy(1, ANN_1), { ...(await copy(2, ANN_1)), recipient_kid: ANN.wire.kid }]]],
  ['3', async () => [2, [await copy(1, ANN_1), { ...(await copy(2, ANN)), recipient_kid: ANN_1.wire.kid }]]],
  ['4', async () => [2, [await copy(1, ANN_1), await copy(2, ANN, others[1]!.K)]]],
  ['5', async () => [2, [await copy(1, ANN_1), await copy(2, ANN, three[0]!.K)]]],
  ['6', async () => [2, [{ ...(await copy(1, ANN_1)), sig: flipped((await copy(1, ANN_1)).sig) }, await copy(2, ANN)]]],
  ['7', async () => [2, [{ ...(await copy(1, ANN_1)), epoch: 2 }, await copy(2, ANN)]]],
  ['8', async () => [2, [await copy(1, ANN_1), await copy(2, ANN), await copy(3, ANN_1)]]],
  ['9', async () => [2, [await copy(1, BEN), await copy(2, ANN)]]],
  ['10', async () => [2, [await copy(1, ANN_3), await copy(2, ANN)]]],
  ['11', async () => [2, [{ ...(await copy(1, ANN_1)), wrapper: CAT.id, wrapper_kid: CAT.wire.kid }, await copy(2, ANN)]]],
  ['12', async () => [2, [await copy(1, ANN_1), await copy(2, ANN)], { epochs: [others[0]!.wire, three[1]!.wire] }]],
  ['13', async () => [3, [await copy(1, ANN_1), await copy(2, ANN_1), await copy(3, ANN)], { epochs: [three[0]!.wire, others[1]!.wire, three[2]!.wire] }]],
  ['14', async () => [2, [await copy(1, ANN_1), await copy(2, ANN)], { epochs: [three[0]!.wire, { ...three[1]!.wire, prev: others[1]!.wire.prev }] }]],
  ['15', async () => [2, [await copy(1, ANN_1), await copy(2, ANN)], { epochs: [three[1]!.wire, three[0]!.wire].map((wire, i) => ({ ...wire, epoch: i + 1 })) }]],
  ['16', async () => [2, [await copy(1, ANN_1), await copy(2, ANN)], { epochs: [three[1]!.wire] }]],
  ['17', async () => [2, [await copy(1, ANN_1), await copy(2, ANN_1)], { epochs: [three[0]!.wire, { ...three[1]!.wire, sig: flipped(three[1]!.wire.sig) }] }]],
  ['18', async () => [3, [await copy(1, ANN, others[0]!.K), await copy(2, ANN_1), await copy(3, ANN)]]],
  ['19', async () => [2, [await copy(1, { ...ANN, pub: { ...BEN.pub, userId: ANN.id } }), await copy(2, ANN)]]],
  ['20', async () => [2, [await copy(1, { ...BEN, pub: { ...ANN_1.pub, userId: BEN.id } }), await copy(2, ANN)]]]
]
for (const [n, made] of refusals)
  test(`new phrase, refused, ${n}`, async () => {
    const [count, wraps, over] = await made()
    const [state, open] = await opens(count, wraps, over)
    assert.deepEqual([state, open, await say('club')], ['bad', 0, 'group keys look wrong'])
  })

const answers: [string, () => Response][] = [
  ['500', () => Response.json({ error: 'broke' }, { status: 500 })],
  ['503', () => new Response('busy', { status: 503 })],
  ['429', () => Response.json({ error: 'slow down' }, { status: 429 })],
  [
    'no connection',
    () => {
      throw new TypeError('Failed to fetch')
    }
  ]
]
let row = 100
const lineBy = async (one: Person, epoch: number, n: number) => {
  const { wire } = await sealGroup(one.signer, { sid: club.sid, cid: GENERAL, epoch, K: three[epoch - 1]!.K }, textInner(`line ${n}`))
  return { ...written[n - 1]!, id: `s${row++}`, from: one.name, from_id: one.id, sealed: wire }
}
const earlier = (times: number) => {
  const one = again(ANN)
  everyone.push(one)
  silent.set(one.wire.kid, times)
  asked = []
  waits = []
  return one
}
const timesAsked = (one: Person) => asked.filter((kid) => kid === one.wire.kid).length
const locks = () => store.get(serverChat('club').linesAtom).map((line) => line.lock)
const signedInAs = (who: Person | null) => async () => {
  cookie = who
  await askWhoAfresh()
}
const halts: [string, () => unknown][] = [goes[1]!, stops[0]!, leaves, ['stop 6', signedInAs(null)], ['stop 7', signedInAs(BEN)]]
const askAgain = async () => {
  await until(() => retries.size > 0, 'never waited')
  await settle()
  waitOver()
}
const neverAgain = async () => {
  await settle()
  waitOver()
  await rest()
}

type Setting = [number, Row[], Partial<Shown>?]
const lookups: [string, (one: Person) => Promise<Setting>][] = [
  ['a copy, to', async (one) => [2, [await copy(1, one), await copy(2, ANN)]]],
  ['a copy, by', async (one) => [2, [wrapWire(await wrapTo(one.signer, ANN.pub, club.sid, 1, three[0]!.K)) as Row, await copy(2, ANN)]]],
  [
    'an epoch',
    async (one) => {
      const { epoch } = await createEpoch(one.signer, club.sid, 1, 'create', everybody.map((each) => each.id), null, three[0]!.K)
      return [1, [await copy(1, ANN)], { epochs: [epochWire(epoch) as Row] }]
    }
  ]
]
for (const [what, made] of lookups) {
  for (const [how, says] of answers)
    test(`lost answer, ${what}, ${how}`, async () => {
      const one = earlier(1)
      silence = says
      const states: unknown[] = []
      const off = store.sub(groupKeysAtom, () => states.push(store.get(groupKeysAtom)?.state))
      const [count, wraps, over] = await made(one)
      await begin(count, wraps, over)
      await askAgain()
      const got = await seen()
      off()
      assert.deepEqual([got, states.includes('bad'), timesAsked(one), waits], [['ready', count * 2, count * 2], false, 2, [5_000]])
    })

  for (const [stop, act] of halts)
    test(`lost answer, ${what}, ${stop}`, async () => {
      const one = earlier(9)
      silence = answers[0]![1]
      await begin(...(await made(one)))
      await until(() => timesAsked(one) === 1 && retries.size === 1, 'never waited')
      await settle()
      await act()
      await neverAgain()
      assert.deepEqual([timesAsked(one), waits], [1, [5_000]])
    })
}

const linesBy = async (one: Person): Promise<Setting> => [
  2,
  [await copy(1, ANN), await copy(2, ANN)],
  { lines: [await lineBy(BEN, 1, 1), await lineBy(one, 1, 2), await lineBy(one, 2, 3), await lineBy(one, 2, 4)] }
]
const lineWaits = async (one: Person) => {
  await begin(...(await linesBy(one)))
  await until(() => timesAsked(one) === 1 && retries.size === 1, 'never waited')
  await settle()
  assert.deepEqual([store.get(groupKeysAtom)?.state, locks(), timesAsked(one)], ['ready', ['ok', 'pending', 'pending', 'pending'], 1])
}

for (const [how, says] of answers)
  test(`lost answer, lines, ${how}`, async () => {
    const one = earlier(1)
    silence = says
    await lineWaits(one)
    await askAgain()
    await until(() => locks().every((lock) => lock === 'ok'), 'never opened')
    assert.deepEqual([await seen(), timesAsked(one), waits], [['ready', 4, 4], 2, [5_000]])
  })

test('lost answer, lines, slow keys', async () => {
  const one = earlier(1)
  silence = answers[0]![1]
  slowKeys(10)
  await lineWaits(one)
  await askAgain()
  await until(() => locks().every((lock) => lock === 'ok'), 'never opened')
  assert.deepEqual([await seen(), timesAsked(one), waits], [['ready', 4, 4], 2, [5_000]])
})

test('lost answer, lines, more than once', async () => {
  const one = earlier(3)
  silence = answers[0]![1]
  await lineWaits(one)
  for (let i = 0; i < 3; i++) await askAgain()
  await until(() => locks().every((lock) => lock === 'ok'), 'never opened')
  assert.deepEqual([timesAsked(one), waits], [4, [5_000, 10_000, 20_000]])
})

for (const [stop, act] of halts)
  test(`lost answer, lines, ${stop}`, async () => {
    const one = earlier(9)
    silence = answers[0]![1]
    await lineWaits(one)
    await act()
    await neverAgain()
    assert.deepEqual([timesAsked(one), waits], [1, [5_000]])
  })

test('no such key, a copy', async () => {
  const one = again(ANN)
  asked = []
  waits = []
  assert.deepEqual((await opens(2, [await copy(1, one), await copy(2, ANN)])).slice(0, 2), ['bad', 0])
  await neverAgain()
  assert.deepEqual([timesAsked(one), waits, store.get(groupKeysAtom)?.state], [1, [], 'bad'])
})

test('no such key, lines', async () => {
  const one = again(ANN)
  asked = []
  waits = []
  await opens(...(await linesBy(one)))
  const before = timesAsked(one)
  await neverAgain()
  await load('club')
  await settle()
  assert.deepEqual([locks(), timesAsked(one), waits], [['ok', 'bad', 'bad', 'bad'], before, []])
})

const chatLines = () => store.get(serverChat('club').linesAtom)
const timesShown = () => {
  const times = new Map<string, number>()
  let before = chatLines()
  const off = store.sub(serverChat('club').linesAtom, () => {
    const now = chatLines()
    for (const line of now) if (line.lock === 'ok' && !before.includes(line)) times.set(line.id, (times.get(line.id) ?? 0) + 1)
    before = now
  })
  return { times: () => Object.fromEntries(times), off }
}
const comeIn = async () => begin(2, [await copy(1, ANN), await copy(2, ANN)], { lines: written.slice(1, 3) })
const toSecond = await sealGroup(BEN.signer, { sid: club.sid, cid: GENERAL, epoch: 1, K: three[0]!.K }, textInner('line 3', { reply: { id: 's2' } }))
const answersSecond = { ...written[2]!, sealed: toSecond.wire }
const comeBack = async () => {
  await begin(1, [await copy(1, ANN)], { lines: [written[0]!, written[1]!, answersSecond] })
  await until(() => chatLines().length === 3 && chatLines().every((line) => line.lock === 'ok'), 'never opened')
  await settle()
  const chat = serverChat('club')
  for (const { id } of chatLines()) chat.removeLine(id, 'general')
  store.set(chat.deletedAtom, new Set())
  for (const key of disk.get('cache')!.keys()) if (!key.endsWith('2')) disk.get('cache')!.delete(key)
  shown!.lines = [written[0]!, answersSecond]
  chat.seal!.renew('general')
}
const everyStep = async (start: () => Promise<void>, during: (gate: Gate) => Promise<unknown>, least: number) => {
  const out = new Map<string, number[]>()
  for (let at = 1; ; at++) {
    const gate = new Gate()
    await start()
    steps = { at, gate, asked: 0, all: 0 }
    await settle()
    if (!gate.reached) await settle()
    if (!gate.reached) {
      assert.ok(at > least, `only ${at - 1} steps`)
      return Object.fromEntries(out)
    }
    const end = JSON.stringify(await during(gate))
    out.set(end, [...(out.get(end) ?? []), at])
    steps = null
  }
}
const sameAtEach = (got: Record<string, number[]>, wanted: unknown) => assert.deepEqual(Object.entries(got).filter(([end]) => end !== JSON.stringify(wanted)), [])
const said = () => chatLines().map((line) => [line.lock, line.text])
const OPEN = [['ok', 'line 2'], ['ok', 'line 3']]

for (const [what, act] of [['once', () => load('club')], ['twice', async () => (await load('club'), await settle(), await load('club'))], ['without a wait', () => void load('club')]] as const)
  test(`keys again at each step, ${what}`, async () => {
    const got = await everyStep(
      comeIn,
      async (gate) => {
        const shows = timesShown()
        const first = chatLines().filter((line) => line.lock === 'ok').length
        steps!.asked = 0
        await act()
        await settle()
        gate.open()
        await settle()
        shows.off()
        return [said(), first + Object.values(shows.times()).reduce((all, one) => all + one, 0), steps!.asked]
      },
      20
    )
    sameAtEach(got, [OPEN, 2, what === 'twice' ? 4 : 2])
  })

test('keys again at each step, an answer to a deleted line', async () => {
  const got = await everyStep(
    comeBack,
    async (gate) => {
      await load('club')
      gate.open()
      await settle()
      return [chatLines().map((line) => [line.lock, line.reply?.id]), [...store.get(serverChat('club').deletedAtom)]]
    },
    7
  )
  sameAtEach(got, [[['ok', null], ['ok', 's2']], ['general/s2']])
})

const unlockAgain = async () => {
  await until(() => ['locked', 'ready'].includes(store.get(shieldStateAtom)), 'the keys never loaded')
  if (store.get(shieldStateAtom) === 'locked') assert.equal(await unlockShield(ANN.phrase), 'ok')
}
const between: [string, () => unknown, () => unknown][] = [
  ['stop 1', () => lockShield(), unlockAgain],
  ['stop 5', leaves[1], async () => (await become(ANN), await unlockAgain(), show('club'))],
  ['stop 7', async () => (await become(BEN), show('club')), async () => (await become(ANN), await unlockAgain(), show('club'))],
  ['way 3', async () => (show('den'), await ready('den')), () => show('club')]
]
for (const [what, act, back] of between) {
  test(`opening, each step, ${what}`, async () => {
    const got = await everyStep(
      comeIn,
      async (gate) => {
        await act()
        await settle()
        const shows = timesShown()
        gate.open()
        await settle()
        shows.off()
        const late = shows.times()
        await back()
        await ready('club')
        await settle()
        return [late, said()]
      },
      20
    )
    sameAtEach(got, [{}, OPEN])
  })

  test(`opening, each step, ${what} and back`, async () => {
    const got = await everyStep(
      comeIn,
      async (gate) => {
        await act()
        await settle()
        await back()
        await ready('club')
        await settle()
        gate.open()
        await settle()
        return said()
      },
      20
    )
    sameAtEach(got, OPEN)
  })
}
