import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

await import('./alias.ts')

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

let items: Record<string, ReturnType<typeof row>[]> = {}
let puts: string[] = []

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (init?.method === 'PUT') puts.push(path)
  const group = path.match(/^\/api\/groups\/(\w+)\?/)?.[1]
  const body = group ? groupOf(group)
    : path === '/api/notifications' ? { settings: {}, items: items[store.get(meAtom) ?? ''] ?? [] }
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
const { dmSheetAtom } = await import('../src/infra/atoms/dm-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')

const settle = () => new Promise((done) => setTimeout(done, 10))
const unread = () => (store.get(notificationsAtom) ?? []).filter((n) => !n.read).map((n) => n.channel)
const read = (channel: string) => `/api/groups/${channel.replace('/', '/channels/')}/read`

let away: () => void = () => undefined

async function show(group: string, channel = 'general') {
  away()
  enterRoom(group)
  await settle()
  serverChat(group).showChannel(channel)
  away = chatShown(group)
}
async function leave() {
  away()
  away = () => undefined
  leaveRoom()
  await settle()
}
const hear = async (id: number, channel: string) => {
  port.onmessage?.({ data: { kind: 'frame', frame: { type: 'notification', ...row(id, channel) } } })
  await settle()
}
async function signIn(name: string | null) {
  store.set(meAtom, name)
  forgetNotifications()
  await loadNotifications()
}

startEvents()
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref())

beforeEach(async () => {
  items = { ann: [row(3, 'den/memes'), row(2, 'den/general')], bea: [row(9, 'club/general'), row(8, 'den/general')] }
  await signIn('ann')
  puts = []
})
afterEach(async () => {
  await leave()
  await signIn(null)
})

test('a group opened straight from another one is read, both on the same channel name', async () => {
  await show('club')
  assert.deepEqual(unread(), ['den/memes', 'den/general'])
  await show('den')
  assert.deepEqual(unread(), ['den/memes'])
  assert.deepEqual(puts, [read('den/general')])
})

test('a group opened from another channel name reads only the channel shown', async () => {
  await show('club', 'memes')
  await show('den')
  assert.deepEqual(unread(), ['den/memes'])
  assert.deepEqual(puts, [read('den/general')])
})

test('another account reads only its own rows, signed out nothing', async () => {
  await show('club')
  await signIn(null)
  await show('den')
  assert.deepEqual(puts, [])
  await signIn('bea')
  assert.deepEqual(unread(), ['club/general'])
  assert.deepEqual(puts, [read('den/general')])
})

test('a line that comes while the voice room is shown in place of the chat stays unread until the chat is back', async () => {
  await show('club')
  away()
  await hear(10, 'club/general')
  assert.deepEqual(unread(), ['club/general', 'den/memes', 'den/general'])
  assert.deepEqual(puts, [])
  away = chatShown('club')
  assert.deepEqual(unread(), ['den/memes', 'den/general'])
  assert.deepEqual(puts, [read('club/general')])
})

test('a group left before its chat is drawn stays unread', async () => {
  enterRoom('den')
  await settle()
  serverChat('den').showChannel('general')
  await loadNotifications()
  assert.deepEqual(unread(), ['den/memes', 'den/general'])
  await leave()
  assert.deepEqual(unread(), ['den/memes', 'den/general'])
  assert.deepEqual(puts, [])
})

test('a line that comes under a direct message sheet stays unread until the sheet is closed', async () => {
  await show('club')
  store.set(dmSheetAtom, true)
  await hear(10, 'club/general')
  assert.deepEqual(unread(), ['club/general', 'den/memes', 'den/general'])
  assert.deepEqual(puts, [])
  store.set(dmSheetAtom, false)
  assert.deepEqual(unread(), ['den/memes', 'den/general'])
  assert.deepEqual(puts, [read('club/general')])
})

test('a line that comes while the chat is shown is read at once', async () => {
  await show('club')
  await hear(10, 'club/general')
  assert.deepEqual(unread(), ['den/memes', 'den/general'])
  assert.deepEqual(puts, [read('club/general')])
})
