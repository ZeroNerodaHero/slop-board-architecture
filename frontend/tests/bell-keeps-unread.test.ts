import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')
mock.timers.enable({ apis: ['setTimeout'] })

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage() {}
}
Object.assign(globalThis, { SharedWorker: class { port = port } })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const groupOf = (name: string) => ({
  name, badge: name, color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [], channels: ['general', 'memes'].map((channel) => ({ name: channel, about: '', home: channel === 'general' })), roster: [], roster_next: null, holders: {}, muted: []
})
const row = (id: number, channel: string) => ({ id, kind: 'chat', name: 'bob', actor: 'u-bob', verified: true, avatar: null, at: id, read: false, text: 'hi', session: null, channel })

const seen = (id: number, channel: string) => ({ ...row(id, channel), read: true })

let items: ReturnType<typeof row>[] = []
let held: Promise<void> | null = null
let readUpTo: number[] = []

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (path === '/api/notifications/read') {
    readUpTo.push((JSON.parse(String(init?.body)) as { id: number }).id)
    return Response.json(null)
  }
  if (path.startsWith('/api/notifications')) await held
  if (init?.method === 'DELETE') return Response.json({ error: 'no' }, { status: 500 })
  const group = path.match(/^\/api\/groups\/(\w+)\?/)?.[1]
  const body = group ? groupOf(group)
    : path === '/api/notifications' ? { settings: {}, items }
    : path.includes('/messages') ? { general: [], memes: [] }
    : path === '/api/explore' ? { yours: [], discover: [] }
    : path === '/api/dms' || path === '/api/groups' ? []
    : {}
  return Response.json(body)
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { chatShown, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { dismissNotification, forgetNotifications, KEEP, loadNotifications, markNotificationsRead, notificationsAtom, unreadNotificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { groupUnreadAtom } = await import('../src/infra/atoms/unread-atoms.ts')

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
}
const list = () => store.get(notificationsAtom) ?? []
const ids = () => list().map((n) => n.id)
const unread = () => list().filter((n) => !n.read).map((n) => n.id)
const beside = (group: string) => store.get(groupUnreadAtom).get(group)
const numbers = (from: number, to: number) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + (to < from ? -i : i))

let away: () => void = () => undefined

const tell = (line: object) => port.onmessage?.({ data: { kind: 'frame', frame: { type: 'notification', ...line } } })
const hear = (id: number, channel: string) => tell(row(id, channel))

const wrongWayRound = [
  { what: 'a channel', line: (id: number) => row(id, 'den/general'), other: (id: number) => row(id, 'den/memes') },
  { what: 'mentions', line: (id: number) => ({ ...row(id, 'den/general'), kind: 'mention' }), other: (id: number) => row(id, 'den/general') },
  { what: 'private messages', line: (id: number) => ({ ...row(id, ''), kind: 'dm', channel: null }), other: (id: number) => ({ ...row(id, ''), kind: 'dm', channel: null, name: 'cat', actor: 'u-cat' }) }
]

async function openBell() {
  forgetNotifications()
  await loadNotifications()
}

startEvents()
after(() => setImmediate(() => process.exit(process.exitCode ?? 0)))

beforeEach(async () => {
  items = []
  readUpTo = []
  store.set(meAtom, 'ann')
  enterRoom('club')
  await settle()
  serverChat('club').showChannel('general')
  away = chatShown('club')
})
afterEach(async () => {
  held = null
  away()
  leaveRoom()
  await settle()
  store.set(meAtom, null)
  forgetNotifications()
})

test('lines read in an open chat leave the unread notices of other chats', async () => {
  items = [row(3, 'den/memes'), row(2, 'den/general')]
  await openBell()
  for (const id of numbers(10, 9 + KEEP + 5)) hear(id, 'club/general')
  assert.deepEqual(unread(), [3, 2])
  assert.deepEqual(ids(), [...numbers(9 + KEEP + 5, 9 + 8), 3, 2])
  assert.equal(ids().length, KEEP)
  assert.equal(beside('den'), 2)
})

test('more unread notices than the list holds: the newest stay, and the numbers go by them', async () => {
  items = [seen(9, 'club/general'), seen(8, 'club/general'), row(7, 'den/memes'), row(6, 'den/general')]
  await openBell()
  const last = 9 + KEEP
  for (const id of numbers(10, last - 1)) hear(id, `hut${id}/general`)
  assert.deepEqual(ids(), numbers(last - 1, 10).concat(7))
  assert.equal(beside('den'), 1)
  hear(last, 'hut/general')
  assert.deepEqual(ids(), numbers(last, 10))
  assert.equal(store.get(unreadNotificationsAtom), KEEP)
  assert.equal(beside('den'), undefined)
  for (const id of [last + 1, last + 2]) {
    hear(id, 'club/general')
    assert.deepEqual(ids(), [id, ...numbers(last, 11)])
    assert.deepEqual(unread(), numbers(last, 11))
  }
})

test('lines that come while the list is on its way take the place of read rows only', async () => {
  const older = numbers(KEEP, 2).map((id) => row(id, `hut${id}/general`))
  items = [...older, seen(1, 'club/general')]
  let answer = () => undefined as void
  held = new Promise((done) => (answer = done))
  const loaded = openBell()
  hear(50, 'club/general')
  hear(51, 'club/general')
  answer()
  await loaded
  assert.deepEqual(ids(), [51, ...numbers(KEEP, 2)])
  assert.deepEqual(unread(), numbers(KEEP, 2))
})

test('a read line the server has let go already takes no unread notice away', async () => {
  items = [row(60, 'den/general'), ...numbers(KEEP, 2).map((id) => row(id, `hut${id}/general`))]
  let answer = () => undefined as void
  held = new Promise((done) => (answer = done))
  const loaded = openBell()
  hear(50, 'club/general')
  answer()
  await loaded
  assert.deepEqual(ids(), [60, ...numbers(KEEP, 2)])
})

test('an unread notice comes back when removing it fails, also after a new line', async () => {
  items = [...numbers(KEEP + 1, 3).map((id) => seen(id, 'club/general')), row(2, 'den/general')]
  await openBell()
  dismissNotification(2)
  hear(50, 'club/general')
  assert.equal(ids().includes(2), false)
  await settle()
  assert.deepEqual(ids(), [50, ...numbers(KEEP + 1, 4), 2])
  assert.deepEqual(unread(), [2])
})

for (const { what, line, other } of wrongWayRound) {
  test(`two lines told the wrong way round keep the newer one: ${what}`, async () => {
    await openBell()
    for (const told of [other(4), line(5), line(7), line(6), line(7), other(3)]) tell(told)
    assert.deepEqual(ids(), [7, 4])
    assert.deepEqual(unread(), [7, 4])
    tell(line(8))
    assert.deepEqual(ids(), [8, 4])
    tell(line(7))
    markNotificationsRead()
    await settle()
    assert.deepEqual(readUpTo, [8])
    assert.deepEqual(unread(), [])
  })

  test(`two lines told the wrong way round while the list is asked for again: ${what}`, async () => {
    items = [other(4) as never, line(3) as never]
    await openBell()
    let answer = () => undefined as void
    held = new Promise((done) => (answer = done))
    const loaded = loadNotifications()
    tell(line(7))
    tell(line(6))
    assert.deepEqual(ids(), [7, 4])
    answer()
    await loaded
    assert.deepEqual(ids(), [7, 4])
    assert.deepEqual(unread(), [7, 4])
    markNotificationsRead()
    await settle()
    assert.deepEqual(readUpTo, [7])
  })
}
