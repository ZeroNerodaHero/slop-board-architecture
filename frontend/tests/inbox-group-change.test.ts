import assert from 'node:assert/strict'
import { after, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
type Row = { id: number; kind: string; name: string; actor: string; verified: boolean; avatar: null; at: number; read: boolean; text: string; session: null; channel: string | null }

const sockets: Socket[] = []
let cookie = 'ann'
let rows: Record<string, Row[]> = {}
let held: (() => void)[] | null = null
let down = false
let asks = 0

class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    queueMicrotask(() => {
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
    if (frame.type === 'auth') this.hear({ type: 'authed', ok: true, name: cookie })
  }
  close() {
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}

Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  window: Object.assign(new EventTarget(), { location: new URL('http://localhost/') }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
})

globalThis.fetch = (async (input: string | URL | Request) => {
  const path = String(input)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: `ticket.${cookie}`, ttl: 30 })
  if (!path.endsWith('/api/notifications')) return Response.json([])
  asks += 1
  const items = rows[cookie] ?? []
  const failing = down
  if (held) await new Promise<void>((go) => held?.push(go))
  if (failing) return Response.json({ error: 'server is down' }, { status: 503 })
  return Response.json({ settings: {}, items })
}) as typeof fetch

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const inbox = await import('../src/infra/atoms/notification-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const row = (id: number, channel: string | null, kind = 'chat'): Row => ({ id, kind, name: 'bob', actor: 'b', verified: true, avatar: null, at: id, read: false, text: 'words', session: null, channel })
const hear = (frame: Frame) => sockets.at(-1)?.hear(frame)
const change = (what: string, more: Frame = {}, group = 'cats') => hear({ type: 'group', group, what, ...more })
const shown = () => (store.get(inbox.notificationsAtom) ?? []).map((n) => n.id)
const unread = () => store.get(inbox.unreadNotificationsAtom)

async function signIn(who: string) {
  cookie = who
  store.set(meAtom, who)
  inbox.forgetNotifications()
  await inbox.loadNotifications().catch(() => undefined)
}

const all = [row(4, 'cats/general'), row(3, 'cats/memes', 'mention'), row(2, 'dogs/general'), row(1, null, 'follow')]
const others = all.slice(2)

after(() => {
  for (const socket of sockets) socket.close()
  mock.timers.reset()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

startEvents()
await settle()

beforeEach(async () => {
  held = null
  down = false
  rows = { ann: all, ben: [row(9, 'cats/general')] }
  await signIn('ann')
  asks = 0
})

for (const [what, more] of [
  ['left', { who: 'ann' }],
  ['banned', { who: 'ann' }],
  ['unheld', { who: 'ann' }],
  ['unrole', { id: 'r', channels_changed: false }],
  ['seers', {}],
  ['role', { role: { id: 'r' }, channels_changed: true }],
  ['access', { public: false }]
] as [string, Frame][]) {
  test(`an open page lists again what the server still shows after ${what}`, async () => {
    assert.deepEqual([shown(), unread()], [[4, 3, 2, 1], 4])
    rows.ann = others
    change(what, more)
    await settle()
    assert.deepEqual([shown(), unread(), asks], [[2, 1], 2, 1])
  })
}

test('coming back brings the rows back', async () => {
  rows.ann = others
  change('left', { who: 'ann' })
  await settle()
  rows.ann = all
  change('joined', { who: 'ann' })
  await settle()
  assert.deepEqual([shown(), unread()], [[4, 3, 2, 1], 4])
})

test('news about somebody else or a group without rows asks for nothing', async () => {
  for (const what of ['joined', 'left', 'banned', 'held', 'unheld', 'owner']) change(what, { who: 'bob' })
  change('access', { public: false }, 'birds')
  change('unrole', { id: 'r' }, 'cat')
  change('role', { role: { id: 'r' }, channels_changed: false })
  change('about', { about: 'x' })
  await settle()
  assert.deepEqual([shown(), asks], [[4, 3, 2, 1], 0])
})

test('an answer asked for before leaving is asked for again', async () => {
  held = []
  const asked = inbox.loadNotifications()
  await settle()
  rows.ann = others
  change('left', { who: 'ann' })
  const waiting = held
  held = null
  for (const go of waiting) go()
  await asked
  await settle()
  assert.deepEqual([shown(), asks], [[2, 1], 2])
})

test('a failed ask after leaving is made again by itself', async () => {
  rows.ann = others
  down = true
  change('left', { who: 'ann' })
  await settle()
  down = false
  for (let i = 0; i < 60 && shown().length > 2; i++) {
    mock.timers.tick(1_000)
    await settle()
  }
  assert.deepEqual(shown(), [2, 1])
})

test('leaving, then signing out and in as another, never mixes inboxes', async () => {
  held = []
  rows.ann = others
  change('left', { who: 'ann' })
  await settle()
  const waiting = held
  held = null
  store.set(meAtom, null)
  inbox.forgetNotifications()
  change('left', { who: 'ann' })
  await settle()
  assert.deepEqual(shown(), [])
  await signIn('ben')
  asks = 0
  for (const go of waiting) go()
  change('left', { who: 'ann' })
  await settle()
  assert.deepEqual([shown(), asks], [[9], 0])
  await signIn('ann')
  assert.deepEqual(shown(), [2, 1])
})
