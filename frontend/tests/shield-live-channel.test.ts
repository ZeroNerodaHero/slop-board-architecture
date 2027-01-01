import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { settle } from './quiet.ts'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (/\/ChatEmbeds\.tsx/.test(url)) return { format: 'module', source: 'export const embedOf = () => null', shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const { openGroup, sealGroup } = await import('../src/infra/shield/envelope.ts')
const { epochWire, wrapWire } = await import('../src/infra/shield/group-check.ts')
const { createEpoch, wrapTo } = await import('../src/infra/shield/group-keys.ts')
const { textInner } = await import('../src/infra/shield/inner.ts')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { rawSigner } = await import('../src/infra/shield/primitives.ts')

type Row = Record<string, unknown>
const heard = new EventTarget()
const kept = new Map<string, string>()
const disk = new Map<string, Map<string, unknown>>()
const answer = <T>(result: T, tx?: { oncomplete: (() => void) | null }) => {
  const request = { result, onsuccess: null as (() => void) | null }
  setImmediate(() => {
    request.onsuccess?.()
    setImmediate(() => tx?.oncomplete?.())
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
      oncomplete: null as (() => void) | null,
      objectStore: (name: string) => {
        const rows = disk.get(name)!
        return {
          get: (key: string) => answer(rows.get(key), tx),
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
const CLIPS = '55555555-5555-4555-8555-555555555555'
const { K, epoch } = await createEpoch(BEN.signer, SID, 1, 'create', [ANN.id, BEN.id], null)
const second = await createEpoch(BEN.signer, SID, 2, 'manual', [ANN.id, BEN.id], K)
const epochs = [epoch]
const wraps = [wrapWire(await wrapTo(BEN.signer, ANN.pub, SID, 1, K))]

const sealedBy = async (n: number, text: string, cid: string, channel: string, reply: string | null = null, embed: { url: string; title: string } | null = null, key = { epoch: 1, K }) => ({
  id: `s${n}`, from: 'ben', from_id: BEN.id, verified: true, groups: [], avatar: null, at: Date.now(), reactions: [], channel,
  sealed: (await sealGroup(BEN.signer, { sid: SID, cid, ...key }, textInner(text, { reply: reply ? { id: reply } : null, embed }))).wire
})
let posted: Row[] = []
let earlier: Row[] = []
const members = [ANN, BEN].map((one) => ({ name: one.name, id: one.id, kid: one.wire.kid }))
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://local').pathname
  if (path === '/api/me') return Response.json({ id: ANN.id, name: 'ann' })
  if (path === '/api/shield/config')
    return Response.json({ enabled: { keys: true, dms: true, media: true, groups: true, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'local' })
  if (path === '/api/shield/me') return Response.json({ key: ANN.wire, history: [], logins: 1 })
  if (path === '/api/groups/club')
    return Response.json({
      name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 2, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: { appearance: false, roles: false, channels: true, kick: false, ban: false }, roles: [], roster: [], roster_next: null, holders: {},
      channels: [{ name: 'general', uid: GENERAL, about: '', home: true, can_delete: false }],
      shield: { id: SID, epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 }
    })
  if (path === '/api/groups/club/shield')
    return Response.json({ shield_id: SID, epoch: epochs.length, rotate_since: null, epochs: epochs.map(epochWire), my_wraps: wraps, keepers: [], owners: ['ben'], keeper: false, members, pending: [], awaiting_keys: [] })
  if (path === '/api/groups/club/shield/keys') return Response.json([ANN.wire, BEN.wire])
  if (path.endsWith('/sealed') && init.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Row
    posted.push(body)
    return Response.json({ id: `s${100 + posted.length}`, from: 'ann', from_id: ANN.id, verified: true, groups: [], avatar: null, at: Date.now(), reactions: [], channel: path.split('/')[5], sealed: body.sealed }, { status: 201 })
  }
  if (path.endsWith('/sealed')) return Response.json({ lines: path.includes('/clips/') ? earlier : [], next: null })
  if (path.endsWith('/messages')) return Response.json({ general: [] })
  return Response.json({})
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { lineKey, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { loadMe } = await import('../src/infra/atoms/auth-atoms.ts')
const { shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
const { unlockShield } = await import('../src/infra/atoms/shield-atoms.ts')
const { groupKeysAtom, openLines } = await import('../src/infra/atoms/shield-group-atoms.ts')
const { send } = await import('../src/infra/shield/group-crypto.ts')
const { store } = await import('../src/infra/store.ts')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { SealedPlaceholder } = await import('../src/shared-components/shield/SealedPlaceholder.tsx' as string)

const until = async (what: () => boolean, why: () => string) => {
  const end = Date.now() + 10_000
  while (!what()) {
    if (Date.now() > end) assert.fail(why())
    await new Promise((done) => setTimeout(done, 5))
  }
}
const chat = serverChat('club')
const shown = () => store.get(chat.linesAtom).map((line) => `${line.lock}:${line.text}`)

startEvents()
await loadMe()
await until(() => store.get(shieldStateAtom) === 'locked', () => store.get(shieldStateAtom))
assert.equal(await unlockShield(ANN.phrase), 'ok')
enterRoom('club')
port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
hear({ type: 'subbed', rev: 1, topics, refused: [], evicted: [] })
await until(() => store.get(groupKeysAtom)?.state === 'ready', () => `keys: ${store.get(groupKeysAtom)?.state}`)
hear({ type: 'group', group: 'club', what: 'channel', channel: { name: 'clips', uid: CLIPS, about: '', home: false, made_by: 'ben', cooldown: 0, kind: 'text' } })
chat.showChannel('clips')

after(() => setTimeout(() => process.exit(), 50).unref())

test('a line said in an encrypted channel made while the page is open is opened', async () => {
  hear({ type: 'group', group: 'club', what: 'sealed', channel: 'clips', line: await sealedBy(7, 'hello from ben', CLIPS, 'clips') })
  await until(() => shown().length === 1 && !shown()[0]!.startsWith('pending'), () => shown().join())
  assert.deepEqual(shown(), ['ok:hello from ben'])
})

test('a line can be sent in an encrypted channel made while the page is open, sealed for that channel', async () => {
  assert.equal(await send('club', 'clips', 'hi ben', null, { pictures: [], video: null, voice: null } as never, 'k1', 'ann'), null)
  assert.equal(posted.length, 1)
  const read = await openGroup(posted[0]!.sealed as never, { sid: SID, cid: CLIPS, rowFrom: ANN.id, senderKey: async () => ANN.pub, epochKey: async () => K })
  assert.equal(read.state, 'ok')
  assert.ok(shown().includes('ok:hi ben'), shown().join())
})

test('a reply in an encrypted channel says deleted when its line is deleted, and after a reload when the page has a hole there', async () => {
  const gone = (id: string) => store.get(chat.deletedAtom).has(lineKey('clips', id))
  const quoted = (id: string) => store.get(chat.linesAtom).find((line) => line.id === id)?.reply?.text
  const say = async (n: number, text: string, reply: string | null = null) => {
    const line = await sealedBy(n, text, CLIPS, 'clips', reply)
    hear({ type: 'group', group: 'club', what: 'sealed', channel: 'clips', line })
    await until(() => store.get(chat.linesAtom).find((l) => l.id === `s${n}`)?.lock === 'ok', () => shown().join())
    return line
  }
  await say(201, 'first')
  await say(202, 'second')
  const kept = [await say(200, 'oldest'), await say(203, 'to first', 's201'), await say(204, 'to second', 's202'), await say(205, 'to an older one', 's7')]
  assert.deepEqual([quoted('s203'), quoted('s204'), quoted('s205')], ['first', 'second', 'hello from ben'])
  hear({ type: 'group', group: 'club', what: 'sealed_delete', channel: 'clips', id: 's201' })
  assert.deepEqual([gone('s201'), gone('s202')], [true, false])

  earlier = kept
  chat.emptyChannel('clips')
  store.set(chat.deletedAtom, new Set<string>())
  await until(() => gone('s201') && gone('s202') && quoted('s205') !== undefined, () => shown().join())
  assert.equal(gone('s7'), false, 'older than the page')
  store.set(chat.deletedAtom, new Set<string>())
  await openLines('club', store.get(chat.linesAtom))
  assert.equal(gone('s201'), false, 'lines that are no page prove nothing')
})

test('the panel is told to keep its place when an encrypted line opens and when its link preview is hidden, once each', async () => {
  let times = 0
  store.sub(chat.resizedAtom, () => times++)
  const told = () => times
  const line = () => store.get(chat.linesAtom).find((l) => l.id === 's301')
  await settle()
  const start = told()
  hear({ type: 'group', group: 'club', what: 'sealed', channel: 'clips', line: await sealedBy(301, 'see this', CLIPS, 'clips', null, { url: 'https://a.example/', title: 'a page' }) })
  await until(() => line()?.lock === 'ok', () => shown().join())
  assert.equal(line()?.embed?.title, 'a page')
  assert.equal(told(), start + 1)
  const hide = (hidden: boolean, channel = 'clips') => hear({ type: 'group', group: 'club', what: 'sealed_embed', channel, id: 's301', hidden })
  hide(true, 'general')
  assert.equal(told(), start + 1)
  hide(true)
  assert.equal(line()?.embed, null)
  assert.equal(told(), start + 2)
  hide(true)
  assert.equal(told(), start + 2)
})

test('a line whose key has not come says it waits for the key, and opens by itself once the key is there', async () => {
  const line = () => store.get(chat.linesAtom).find((l) => l.id === 's401')
  const words = (state = line()?.lock, group = true) => renderToStaticMarkup(createElement(SealedPlaceholder, { state, group })).replace(/<[^>]*>/g, '')
  epochs.push(second.epoch)
  hear({ type: 'group', group: 'club', what: 'epoch', epoch: 2, by: 'ben', reason: 'manual' })
  await until(() => store.get(groupKeysAtom)?.state === 'awaiting', () => `keys: ${store.get(groupKeysAtom)?.state}`)
  hear({ type: 'group', group: 'club', what: 'sealed', channel: 'clips', line: await sealedBy(401, 'said to a member', CLIPS, 'clips', null, null, { epoch: 2, K: second.K }) })
  await until(() => line()?.lock === 'nokey', () => shown().join())
  assert.equal(words(), '🔒 waiting for the key')
  assert.equal(words('bad'), '🔒 couldn&#x27;t verify this message')
  assert.equal(words('update'), '🔒 update the app to read this')
  assert.equal(words('nokey', false), '🔒 sent for an older key')

  wraps.push(wrapWire(await wrapTo(BEN.signer, ANN.pub, SID, 2, second.K)))
  hear({ type: 'group', group: 'club', what: 'wrapped', who: ['ann'], epoch: 2 })
  await until(() => line()?.lock === 'ok', () => shown().join())
  assert.equal(line()?.text, 'said to a member')
})
