import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { settle } from './quiet.ts'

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

const { epochWire, wrapWire } = await import('../src/infra/shield/group-check.ts')
const { createEpoch, wrapTo } = await import('../src/infra/shield/group-keys.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner } = await import('../src/infra/shield/primitives.ts')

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
let writing: Gate | null = null
const answer = <T>(result: T, tx?: { open: number; oncomplete: (() => void) | null }, wait: Gate | null = null) => {
  const request = { result, onsuccess: null as (() => void) | null }
  if (tx) tx.open += 1
  setImmediate(async () => {
    if (wait) await wait.pass()
    request.onsuccess?.()
    setImmediate(() => {
      if (tx && (tx.open -= 1) === 0) tx.oncomplete?.()
    })
  })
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
      open: 0,
      oncomplete: null as (() => void) | null,
      objectStore: (name: string) => {
        const rows = disk.get(name)!
        return {
          get: (key: string) => answer(rows.get(key), tx),
          put: (value: unknown, key: string) => answer(void rows.set(key, value), tx, name === 'cache' ? writing : null),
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
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })

const person = (name: string, id: string) => {
  const phrase = newPhrase()
  const keys = derive(phrase, id)
  const pub = publicOf(keys, id, 1)
  return { name, id, phrase, signer: rawSigner(keys, id), pub, wire: toWire(pub) }
}
const ANN = person('ann', '11111111-1111-4111-8111-111111111111')
const BEN = person('ben', '22222222-2222-4222-8222-222222222222')
const SID = '33333333-3333-4333-8333-333333333333'
const GENERAL = '44444444-4444-4444-8444-444444444444'
const CAT = person('cat', '55555555-5555-4555-8555-555555555555')
const DAN = person('dan', '66666666-6666-4666-8666-666666666666')
let hasKeys = false
const { K, epoch } = await createEpoch(BEN.signer, SID, 1, 'create', [ANN.id, BEN.id, CAT.id], null)
const wraps = new Map<string, unknown>()
for (const one of [ANN, CAT]) wraps.set(one.id, wrapWire(await wrapTo(BEN.signer, one.pub, SID, 1, K)))

type Person = typeof ANN
let cookie: Person | null = ANN
let sent = 0
const late = () => new DOMException('The operation timed out.', 'TimeoutError')
let answering: Gate | null = null
let pressing: Gate | null = null
let works = true
let lost: (() => Error) | null = null
let held: Row[] | null = []
const asked: string[] = []
const approved: string[] = []
let sealing: Gate | null = null
const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
crypto.subtle.encrypt = async (...args: Parameters<typeof encrypt>) => {
  const gate = sealing
  sealing = null
  await gate?.pass()
  return encrypt(...args)
}
const members = [ANN, BEN, CAT].map((one) => ({ name: one.name, id: one.id, kid: one.wire.kid }))
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://local').pathname
  const who = cookie
  if (path === '/api/me') return Response.json({ id: who?.id ?? null, name: who?.name ?? null })
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: true, groups: true, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'local' })
  if (path === '/api/shield/me') return Response.json({ key: who === DAN && !hasKeys ? null : (who?.wire ?? null), history: [], logins: 1 })
  if (path === '/api/groups/club')
    return Response.json({
      name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 3, mine: !!who, public: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: { appearance: false, roles: false, channels: false, kick: false, ban: false }, roles: [], roster: [], roster_next: null, holders: {},
      channels: [{ name: 'general', uid: GENERAL, about: '', home: true, can_delete: false }],
      shield: who ? { id: SID, epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 } : null
    })
  if (path === '/api/groups/club/shield')
    return Response.json({ shield_id: SID, epoch: 1, rotate_since: null, epochs: [epochWire(epoch)], my_wraps: [wraps.get(who!.id)], keepers: [], owners: ['ben'], keeper: false, members, pending: [], awaiting_keys: [] })
  if (path === '/api/groups/club/shield/keys') return Response.json([ANN.wire, BEN.wire, CAT.wire])
  if (init.method === 'POST' && (path.endsWith('/sealed') || path === '/api/dm/ben')) {
    const { sealed } = JSON.parse(String(init.body)) as Row
    const row = 100 + ++sent
    await answering?.pass()
    const line = { from: who!.name, verified: true, groups: [], avatar: null, at: Date.now(), reactions: [], sealed }
    return Response.json(path === '/api/dm/ben' ? { ...line, id: row, to: 'ben', text: '', images: [], reply: null } : { ...line, id: `s${row}`, from_id: who!.id, channel: 'general' }, { status: 201 })
  }
  if (init.method === 'PUT' && path === '/api/shield/keys') {
    const { created_ms: _made, ...key } = JSON.parse(String(init.body)) as Row
    await pressing?.pass()
    if (!works) return Response.json({ error: 'broke' }, { status: 400 })
    who!.wire = { ...who!.wire, ...key }
    if (who === DAN) hasKeys = true
    return Response.json({ key: { ...who!.wire, user_id: who!.id } })
  }
  if (path === '/api/shield/keys/ben') {
    await pressing?.pass()
    return Response.json(BEN.wire)
  }
  if (path.endsWith('/approve')) {
    approved.push(who!.name)
    return Response.json({})
  }
  if (path.includes('/react')) {
    asked.push(`${init.method} ${path.split('/sealed/')[1]} ${init.body}`)
    await pressing?.pass()
    if (lost) throw lost()
    return works ? Response.json({ reactions: [{ emoji: '👍', names: ['ann'], count: 1, mine: true }] }) : Response.json({ error: 'broke' }, { status: 400 })
  }
  if (path.endsWith('/sealed')) {
    const around = new URL(String(input), 'http://local').searchParams.get('around')
    if (around) asked.push(`look ${around}`)
    if (around && !held) throw late()
    return Response.json({ lines: around ? held : [], next: null })
  }
  if (path.endsWith('/messages')) return Response.json({ general: [] })
  if (path === '/api/dms') return Response.json([{ id: BEN.id, name: 'ben', avatar: null, verified: true, bio: '', presence: 'online', unread: 0 }])
  if (path === '/api/dm/ben')
    return Response.json({ name: 'ben', friends: true, lines: [], shield: { on: true, by: null, at: null, optin: false, pending: null }, keys: { me: who?.wire.kid ?? null, them: BEN.wire } })
  return Response.json({})
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { accountAtom, askWhoAfresh, loadMe, meAtom, nameChanged } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmThreadsAtom, loadDms, selectDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
const { confirmSetup, shieldBusyAtom, shieldErrorAtom, shieldSigner, unlockShield } = await import('../src/infra/atoms/shield-atoms.ts')
const { groupKeysAtom } = await import('../src/infra/atoms/shield-group-atoms.ts')
const { approve, send } = await import('../src/infra/shield/group-crypto.ts')
const { sendSealed } = await import('../src/infra/shield/dm-crypto.ts')
const { refusalWords } = await import('../src/infra/unsaved.ts')
const { waitingAtom } = await import('../src/infra/refusal-told.ts')
const { store } = await import('../src/infra/store.ts')

const until = async (what: () => boolean, why: string) => {
  const end = Date.now() + 5_000
  while (!what()) {
    if (Date.now() > end) assert.fail(why)
    await new Promise((done) => setTimeout(done, 2))
  }
}

async function become(who: Person | null) {
  cookie = who
  leaveRoom()
  await askWhoAfresh()
  assert.equal(store.get(meAtom), who?.name ?? null)
  enterRoom('club')
  serverChat('club').showChannel('general')
  if (who) {
    await until(() => ['locked', 'ready'].includes(store.get(shieldStateAtom)), 'the keys never loaded')
    if (store.get(shieldStateAtom) === 'locked') assert.equal(await unlockShield(who.phrase), 'ok')
    await until(() => store.get(groupKeysAtom)?.state === 'ready', 'the group never opened')
    await loadDms()
    selectDm('ben')
    await until(() => !!store.get(dmThreadsAtom).ben?.loaded, 'the chat never loaded')
  }
  await settle()
}

startEvents()
store.sub(accountAtom, closeAllDms)
await loadMe()
port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
hear({ type: 'subbed', rev: 1, topics, refused: [], evicted: [] })

beforeEach(async () => {
  answering = sealing = writing = null
  await become(null)
  disk.get('cache')?.clear()
  await become(ANN)
})
after(() => setTimeout(() => process.exit(), 50).unref())

const rows = () => [...(disk.get('cache')?.keys() ?? [])].filter((key) => Number(key.split(':').at(-1)) === 100 + sent).length
const places = {
  group: {
    say: () => send('club', 'general', 'hi there', null, { pictures: [], video: null, voice: null } as never, `k${sent}`, 'ann'),
    lines: () => store.get(serverChat('club').linesAtom).filter((line) => line.id === `s${100 + sent}`).map((line) => `${line.lock}:${line.text}`)
  },
  dm: {
    say: () => sendSealed('ben', 'hi there', null, null, `k${sent}`, 'ann'),
    lines: () => (store.get(dmThreadsAtom).ben?.lines ?? []).filter((line) => line.id === 100 + sent).map((line) => `${line.lock}:${line.text}`)
  }
}
const changes: [string, (Person | null)[]][] = [['nobody', [null]], ['someone else', [CAT]], ['nobody, then someone else', [null, CAT]]]
const back: [string, (Person | null)[]] = ['someone else and back', [CAT, ANN]]

for (const [where, { say, lines }] of Object.entries(places)) {
  const moves = where === 'group' ? [...changes, back] : changes

  test(`${where}: a send with no change is shown and kept`, async () => {
    assert.equal(await say(), null)
    assert.deepEqual(lines(), ['ok:hi there'])
    assert.equal(rows(), 1)
  })

  test(`${where}: a send answered after a rename is shown and kept`, async () => {
    answering = new Gate()
    const said = say()
    await until(() => answering!.reached, 'never asked')
    const account = store.get(accountAtom)
    cookie = { ...ANN, name: 'anna' }
    await nameChanged('anna')
    assert.equal(store.get(accountAtom), account)
    answering.open()
    assert.equal(await said, null)
    assert.deepEqual(lines(), ['ok:hi there'])
    assert.equal(rows(), 1)
  })

  for (const [to, steps] of moves) {
    test(`${where}: a late send stays with its account, ${to}`, async () => {
      answering = new Gate()
      const said = say()
      await until(() => answering!.reached, 'never asked')
      for (const who of steps) await become(who)
      answering.open()
      await said
      await settle()
      assert.deepEqual({ lines: lines(), rows: rows() }, { lines: [], rows: 0 })
    })

    test(`${where}: a change while the row is prepared, ${to}`, async () => {
      answering = new Gate()
      const said = say()
      await until(() => answering!.reached, 'never asked')
      const gate = (sealing = new Gate())
      answering.open()
      await until(() => gate.reached, 'never prepared')
      for (const who of steps) await become(who)
      gate.open()
      await said
      await settle()
      assert.deepEqual({ lines: lines(), rows: rows() }, { lines: [], rows: 0 })
    })

    test(`${where}: a change while the row is written, ${to}`, async () => {
      const gate = (writing = new Gate())
      const said = say()
      await until(() => gate.reached, 'never written')
      writing = null
      for (const who of steps) await become(who)
      gate.open()
      await said
      await settle()
      assert.deepEqual({ lines: lines(), rows: rows() }, { lines: [], rows: 0 })
    })
  }
}

const near = [['the same person', null, true], ['the same person with a new name', 'anna', true], ['someone else', CAT, false], ['nobody', undefined, false]] as const
const turn = async (to: Person | string | null | undefined) => {
  if (to === null) return
  if (typeof to !== 'string') return become(to ?? null)
  cookie = { ...cookie!, name: to }
  await nameChanged(to)
}
const LINE = { id: 's1', from: 'ben', text: 'words', at: 1, images: [], reactions: [], channel: 'general', sealed: 'x', lock: 'ok' }
for (const [who, to, own] of near)
  for (const good of [true, false])
    test(`a reaction in an encrypted group ${good ? 'taken' : 'refused'} late is for the account that pressed: ${who}`, async () => {
      const chat = serverChat('club')
      store.set(chat.linesAtom, [LINE] as never)
      chat.clearNotice()
      works = good
      const gate = (pressing = new Gate())
      chat.react(store.get(chat.linesAtom)[0]!, '👍')
      await until(() => gate.reached, 'never sent')
      await turn(to)
      if (!own) store.set(chat.linesAtom, [LINE] as never)
      gate.open()
      await settle()
      pressing = null
      works = true
      assert.deepEqual([store.get(chat.noticeAtom)?.words ?? '', store.get(chat.linesAtom)[0]?.reactions?.length], [own && !good ? 'broke' : '', own && good ? 1 : 0])
      store.set(chat.linesAtom, [])
      chat.clearNotice()
    })

const thumbs = (...who: string[]) => (who.length ? [{ emoji: '👍', count: who.length, who }] : [])
const heldLine = (...who: string[]) => [{ id: 's1', from: 'ben', from_id: BEN.id, verified: true, groups: [], avatar: null, at: 1, channel: 'general', sealed: {}, reactions: thumbs(...who) }]
const drops: [string, () => Error, string][] = [['no answer', late, 'no answer'], ['a cut line', () => new TypeError('Failed to fetch'), 'could not reach the server']]
for (const [how, loss, why] of drops)
  for (const on of [true, false])
    for (const [truth, lines] of [['done', on ? heldLine('ben', 'ann') : heldLine('ben')], ['not done', on ? heldLine('ben') : heldLine('ben', 'ann')], ['gone with its message', []], ['not to be read', null]] as const)
      test(`a reaction in an encrypted group ${on ? 'put on' : 'taken off'}, ${how}, ${truth}: asked once, looked at once, told only when it is not done`, async () => {
        const chat = serverChat('club')
        store.set(waitingAtom, [])
        asked.length = 0
        const was = on ? thumbs('ben') : thumbs('ben', 'ann')
        store.set(chat.linesAtom, [{ ...LINE, reactions: was }] as never)
        held = lines && [...lines]
        lost = loss
        const gate = (pressing = new Gate())
        for (let twice = 0; twice < 2; twice++) chat.react(store.get(chat.linesAtom)[0]!, '👍')
        await until(() => gate.reached, 'never sent')
        gate.open()
        await settle()
        pressing = lost = null
        held = []
        const isDone = truth === 'done'
        const quiet = isDone || truth === 'gone with its message'
        assert.deepEqual(asked, [`PUT s1/react ${JSON.stringify({ emoji: '👍', on, as: 'ann' })}`, 'look s1'])
        const told = store.get(waitingAtom).flatMap((one) => ('unsaved' in one ? [refusalWords(one.unsaved, true)] : []))
        const tries = `${on ? 'add' : 'remove'} reaction`
        const words = lines ? [`not ${on ? 'added' : 'removed'}: ${why}`, `reaction not ${on ? 'added' : 'removed'}`] : [`${tries}: ${why}`, tries]
        assert.deepEqual(told.map(({ text, lead }) => [text, lead]), quiet ? [] : [words])
        if (truth !== 'gone with its message') assert.deepEqual(store.get(chat.linesAtom)[0]?.reactions, isDone ? lines![0]!.reactions : was)
        store.set(chat.linesAtom, [])
        store.set(waitingAtom, [])
      })

const start = async () => {
  hasKeys = false
  cookie = DAN
  leaveRoom()
  await askWhoAfresh()
  await until(() => store.get(shieldStateAtom) === 'off', 'the keys never loaded')
}
const keptFor = () => (disk.get('self')?.get('self') as { accountId?: string } | undefined)?.accountId
for (const [who, to, own] of near)
  for (const good of [true, false])
    test(`a secret phrase ${good ? 'taken' : 'refused'} late unlocks only the account that typed it: ${who}`, async () => {
      await start()
      works = good
      const gate = (pressing = new Gate())
      const done = confirmSetup(DAN.phrase)
      await until(() => gate.reached, 'never sent')
      await turn(to === 'anna' ? 'danny' : to)
      gate.open()
      await done
      await settle()
      pressing = null
      works = true
      const mine = own ? (good ? DAN.id : undefined) : to?.id
      assert.deepEqual([shieldSigner()?.userId, keptFor(), store.get(shieldErrorAtom), store.get(shieldBusyAtom)], [mine, mine, own && !good ? 'broke' : '', false])
      assert.equal(store.get(shieldStateAtom), own ? (good ? 'ready' : 'off') : to ? 'ready' : 'hidden')
    })

for (const [who, to, own] of near)
  test(`a member let in is let in by the account that pressed: ${who}`, async () => {
    approved.length = 0
    const gate = (pressing = new Gate())
    const done = approve('club', 'ben', BEN.wire.kid)
    await until(() => gate.reached, 'never asked')
    await turn(to)
    gate.open()
    assert.equal(await done, null)
    pressing = null
    assert.deepEqual(approved, own ? [to ?? 'ann'] : [])
  })
