import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
type Row = { id: number; kind: string; name: string; actor: string; verified: boolean; avatar: null; at: number; read: boolean; text: string; session: null; channel: string | null }

const sockets: Socket[] = []
let cookie = 'ann'
let rows: Record<string, Row[]> = {}
let held: (() => void)[] | null = null
let down = false

class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    setTimeout(() => {
      this.readyState = 1
      this.onopen?.()
    }, 1)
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
  const items = rows[cookie] ?? []
  const failing = down
  if (held) await new Promise<void>((go) => held?.push(go))
  if (failing) return Response.json({ error: 'server is down' }, { status: 503 })
  return Response.json({ settings: {}, items })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const inbox = await import('../src/infra/atoms/notification-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { groupUnread } = await import('../src/infra/unread.ts')

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setTimeout(done, 1))
}
const row = (id: number, channel: string, kind = 'chat'): Row => ({ id, kind, name: 'bob', actor: 'b', verified: true, avatar: null, at: id, read: false, text: 'old words', session: null, channel })
const line = (id: number, channel: string) => hear({ type: 'notification', ...row(id, channel) })
const removed = (name: string, id: number) => hear({ type: 'notify_removed', name, id })
const hear = (frame: Frame) => sockets.at(-1)?.hear(frame)
const shown = () => (store.get(inbox.notificationsAtom) ?? []).map((n) => n.id)
const badge = () => groupUnread(store.get(inbox.notificationsAtom) ?? [], new Map()).get('cats')

async function signIn(who: string) {
  cookie = who
  store.set(meAtom, who)
  inbox.forgetNotifications()
  await inbox.loadNotifications().catch(() => undefined)
}

after(() => {
  for (const socket of sockets) socket.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

startEvents()
await settle()

beforeEach(async () => {
  held = null
  down = false
  rows = { ann: [row(3, 'cats/general'), row(2, 'cats/memes', 'mention'), row(1, 'cats/memes')], ben: [row(9, 'cats/general')] }
  await signIn('ann')
})

test('the rows of a deleted channel leave an open page and its unread numbers', () => {
  assert.deepEqual(shown(), [3, 2, 1])
  assert.equal(store.get(inbox.unreadNotificationsAtom), 3)
  assert.equal(badge(), 3)
  removed('ann', 1)
  removed('ann', 2)
  assert.deepEqual(shown(), [3])
  assert.equal(store.get(inbox.unreadNotificationsAtom), 1)
  assert.equal(badge(), 1)
})

test('a line told after its row was already removed does not come back', () => {
  removed('ann', 4)
  line(4, 'cats/memes')
  assert.deepEqual(shown(), [3, 2])
  line(5, 'cats/memes')
  assert.deepEqual(shown(), [5, 3, 2])
})

test('an answer asked for before the channel went does not bring its rows back', async () => {
  held = []
  const asked = inbox.loadNotifications()
  await settle()
  removed('ann', 1)
  removed('ann', 2)
  for (const go of held) go()
  await asked
  assert.deepEqual(shown(), [3])
})

test('a line told after its row was removed takes along the row it had replaced', () => {
  hear({ type: 'notify_read', name: 'ann', id: 1 })
  line(4, 'cats/memes')
  line(5, 'cats/general')
  line(6, 'dogs/memes')
  removed('ann', 7)
  assert.deepEqual(shown(), [6, 5, 4, 2, 1])
  line(7, 'cats/memes')
  assert.deepEqual(shown(), [6, 5, 2, 1], 'only the unread line of that channel goes, not a mention or a read one')
  assert.equal(store.get(inbox.unreadNotificationsAtom), 3)
  assert.equal(badge(), 2)
  line(8, 'cats/memes')
  line(7, 'cats/memes')
  assert.deepEqual(shown(), [8, 6, 5, 2, 1], 'a newer line stays')
})

test('an answer asked for before does not bring the replaced row back', async () => {
  for (const failing of [false, true]) {
    await signIn('ann')
    held = []
    down = failing
    const asked = inbox.loadNotifications()
    await settle()
    const waiting = held
    held = null
    down = false
    removed('ann', 4)
    line(4, 'cats/memes')
    assert.deepEqual(shown(), [3, 2])
    for (const go of waiting) go()
    await asked
    assert.deepEqual(shown(), [3, 2], failing ? 'the answer failed' : 'the answer came')
  }
})

test('a replaced row of one account hides nothing from the next', async () => {
  rows.ben = [row(3, 'cats/memes'), row(2, 'cats/general')]
  held = []
  const late = inbox.loadNotifications()
  await settle()
  const waiting = held
  held = null
  removed('ann', 4)
  line(4, 'cats/memes')
  store.set(meAtom, null)
  inbox.forgetNotifications()
  assert.deepEqual(shown(), [])
  await signIn('ben')
  assert.deepEqual(shown(), [3, 2])
  for (const go of waiting) go()
  await late
  assert.deepEqual(shown(), [3, 2], "ann's late answer")
  hear({ type: 'notification', to: 'ann', ...row(4, 'cats/memes') })
  assert.deepEqual(shown(), [3, 2], 'news for ann')
})

test('signing out and switching accounts never mixes inboxes', async () => {
  removed('ann', 1)
  held = []
  const late = inbox.loadNotifications()
  await settle()
  const waiting = held
  held = null
  store.set(meAtom, null)
  inbox.forgetNotifications()
  assert.deepEqual(shown(), [])
  await signIn('ben')
  assert.deepEqual(shown(), [9])
  for (const go of waiting) go()
  await late
  assert.deepEqual(shown(), [9], "ann's late answer")
  removed('ann', 9)
  assert.deepEqual(shown(), [9], 'news for ann')
  line(1, 'cats/memes')
  assert.deepEqual(shown(), [9, 1], "ann's removed ids do not hide a row of ben's")

  down = true
  await signIn('ann')
  assert.deepEqual(shown(), [])
  assert.equal(store.get(inbox.notificationsFailedAtom), true)
  down = false
  rows.ann = [row(3, 'cats/general')]
  await inbox.loadNotifications()
  assert.deepEqual(shown(), [3])
})
