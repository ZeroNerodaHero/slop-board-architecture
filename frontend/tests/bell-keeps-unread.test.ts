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

const from = (id: number, name: string) => ({ ...row(id, ''), kind: 'dm', channel: null, name, actor: `u-${name}` })
const everyOrder = <T>(told: T[]): T[][] => (told.length < 2 ? [told] : told.flatMap((one, i) => everyOrder(told.toSpliced(i, 1)).map((rest) => [one, ...rest])))

async function reload(kept: object[]) {
  const upTo = Math.max(0, ...readUpTo)
  items = (kept as typeof items).map((n) => ({ ...n, read: n.read || n.id <= upTo })).toSorted((a, b) => b.id - a.id)
  await openBell()
}

for (const [what, told, kept] of [
  ['one person', [from(5, 'bob'), from(6, 'bob')], [6]],
  ['two people', [from(5, 'bob'), from(6, 'cat')], [6, 5]],
  ['two people, one with a newer line', [from(5, 'bob'), from(6, 'cat'), from(7, 'bob')], [7, 6]],
  ['two people, a channel and a mention', [from(5, 'bob'), row(6, 'den/general'), { ...row(7, 'den/general'), kind: 'mention' }, from(8, 'cat')], [8, 7, 6, 5]]
] as const) {
  test(`opening the bell reads every line shown, whatever order they came in: ${what}`, async () => {
    for (const order of everyOrder<{ id: number }>([...told])) {
      const came = order.map((n) => n.id).join()
      readUpTo = []
      items = [seen(2, 'den/general')]
      await openBell()
      for (const line of order) tell(line)
      assert.deepEqual(ids(), [...kept, 2], came)
      assert.deepEqual(unread(), kept, came)
      markNotificationsRead()
      await settle()
      assert.deepEqual(readUpTo, [kept[0]], came)
      assert.equal(store.get(unreadNotificationsAtom), 0, came)
      await reload(told.filter((n) => (kept as readonly number[]).includes(n.id)))
      assert.deepEqual([ids(), unread()], [kept, []], came)
    }
  })
}

test('lines of two people that come the wrong way round while the list is on its way stand by their age', async () => {
  items = [from(3, 'dan') as never]
  let answer = () => undefined as void
  held = new Promise((done) => (answer = done))
  const loaded = openBell()
  tell(from(6, 'cat'))
  tell(from(5, 'bob'))
  answer()
  await loaded
  assert.deepEqual(ids(), [6, 5, 3])
  markNotificationsRead()
  await settle()
  assert.deepEqual(readUpTo, [6])
})

test('a line that comes after the bell was opened stays new', async () => {
  await openBell()
  tell(from(6, 'cat'))
  tell(from(5, 'bob'))
  markNotificationsRead()
  await settle()
  tell(from(8, 'dan'))
  tell(from(7, 'bob'))
  assert.deepEqual(ids(), [8, 7, 6, 5])
  assert.deepEqual(unread(), [8, 7])
  assert.deepEqual(readUpTo, [6])
  await reload([from(5, 'bob'), from(6, 'cat'), from(7, 'bob'), from(8, 'dan')])
  assert.deepEqual(unread(), [8, 7])
})

test('a full list keeps its newest lines and is read up to the top one, whatever order the last ones came in', async () => {
  for (const [first, second] of [[51, 52], [52, 51]]) {
    readUpTo = []
    items = numbers(KEEP + 9, 10).map((id) => row(id, `hut${id}/general`))
    await openBell()
    tell(from(first, `p${first}`))
    tell(from(second, `p${second}`))
    tell(from(4, 'late'))
    assert.deepEqual(ids(), [52, 51, ...numbers(KEEP + 9, 12)])
    markNotificationsRead()
    await settle()
    assert.deepEqual(readUpTo, [52])
    assert.deepEqual(unread(), [])
  }
})
