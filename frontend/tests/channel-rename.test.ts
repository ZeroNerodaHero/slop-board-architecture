import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const channel = (name: string, home = false) => ({ name, about: '', home })
const clubWith = (...names: string[]) => ({
  name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [], channels: [channel('general', true), ...names.map((name) => channel(name))], roster: [], roster_next: null, holders: {}, muted: [] as string[]
})
const row = (id: number, where: string, kind = 'chat') => ({
  id, kind, name: 'bob', actor: 'u-bob', verified: true, avatar: null, at: id, read: false, text: 'hi', session: null, channel: where
})
const SETTINGS = { follow: true, dm: true, chat: true, mention: true }

let who = 'ann'
let club = clubWith('old')
let items: Record<string, ReturnType<typeof row>[]> = {}
let yours: object[] = []
let shut = new Set<string>()
let held: { path: string; go: (status?: number) => void }[] = []
let asked: string[] = []

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  asked.push(`${init?.method ?? 'GET'} ${path}`)
  const body = path.startsWith('/api/groups/club?') ? club
    : path === '/api/notifications' ? { settings: SETTINGS, items: items[who] ?? [] }
    : path === '/api/explore' ? { yours, discover: [] }
    : {}
  const answer = JSON.stringify(body)
  const kept = [...shut].find((start) => path.startsWith(start))
  const status = kept ? await new Promise<number>((done) => held.push({ path, go: (code = 200) => done(code) })) : 200
  return status === 200 ? new Response(answer) : new Response('{"error":"down"}', { status })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { channelRenamedAtom, enterRoom, leaveRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { chatChannelAtom, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { forgetMyServers, loadMyServers, myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts')
const { groupUnreadAtom } = await import('../src/infra/atoms/unread-atoms.ts')
const { IDLE, voiceCallAtom } = await import('../src/infra/atoms/voice-state.ts')
const { hideVoicePip, pipCallKey, voicePipHiddenAtom } = await import('../src/infra/atoms/voice-pip-atoms.ts')
await import('../src/infra/atoms/call-room-atoms.ts')

const settle = () => new Promise((done) => setTimeout(done, 10))
const hear = async (frame: object) => {
  port.onmessage?.({ data: { kind: 'frame', frame } })
  await settle()
}
const rename = (from = 'old', to = 'fresh') => {
  club = { ...club, channels: club.channels.map((c) => (c.name === from ? { ...c, name: to } : c)), muted: club.muted.map((c) => (c === from ? to : c)) }
  for (const list of Object.values(items)) for (const n of list) if (n.channel === `club/${from}`) n.channel = `club/${to}`
  return hear({ type: 'group', group: 'club', what: 'channel_renamed', channel: from, name: to })
}
const release = async (start: string, status?: number) => {
  const at = held.findIndex((one) => one.path.startsWith(start))
  assert.ok(at >= 0, `nothing waits on ${start}`)
  held.splice(at, 1)[0]!.go(status)
  await settle()
}
const list = () => store.get(notificationsAtom)?.map((n) => [n.channel, n.read])
const unread = () => store.get(groupUnreadAtom).get('club') ?? 0
const asks = (what: string) => asked.filter((one) => one === what).length
const open = async (name: string) => {
  serverChat('club').showChannel(name)
  await settle()
}
const enter = async () => {
  enterRoom('club')
  await settle()
}
const signIn = async (name: string | null) => {
  if (name) who = name
  store.set(meAtom, name)
  forgetNotifications()
  forgetMyServers()
  await settle()
}

mock.timers.enable({ apis: ['setInterval'] })
startEvents()
after(leaveRoom)

beforeEach(async () => {
  club = clubWith('old')
  items = { ann: [row(3, 'club/old'), row(2, 'club/old', 'mention'), row(1, 'club/general')] }
  yours = [{ name: 'club', badge: 'clb', color: '#f2cc60', muted: [] }]
  await signIn('ann')
  asked = []
})

afterEach(async () => {
  shut = new Set()
  for (const one of held.splice(0)) one.go()
  store.set(voiceCallAtom, IDLE)
  store.set(chatChannelAtom, '')
  leaveRoom()
  await settle()
})

test('a renamed channel is read when it is opened', async () => {
  await loadNotifications()
  await enter()
  await open('general')
  assert.equal(unread(), 2)
  await rename()
  await open('fresh')
  assert.deepEqual(list(), [['club/fresh', true], ['club/fresh', true], ['club/general', true]])
  assert.equal(unread(), 0)
  assert.equal(asks('PUT /api/groups/club/channels/fresh/read'), 1)
})

test('a row that came while the tab was hidden is read after the open channel is renamed', async () => {
  items.ann = []
  await loadNotifications()
  await enter()
  await open('old')
  page.visibilityState = 'hidden'
  await hear({ type: 'notification', ...row(9, 'club/old') })
  await rename()
  assert.equal(unread(), 1)
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(unread(), 0)
})

test('a list read before a rename is asked for again, not shown', async () => {
  await enter()
  await open('general')
  shut.add('/api/notifications')
  const loading = loadNotifications()
  await settle()
  await rename()
  shut.clear()
  await release('/api/notifications')
  await loading
  assert.equal(asks('GET /api/notifications'), 2)
  assert.deepEqual(list()?.map(([where]) => where), ['club/fresh', 'club/fresh', 'club/general'])
  await open('fresh')
  assert.equal(unread(), 0)
})

test('a row that came before the list has loaded is renamed too', async () => {
  items.ann = []
  await enter()
  await open('general')
  shut.add('/api/notifications')
  const loading = loadNotifications()
  await hear({ type: 'notification', ...row(9, 'club/old') })
  await rename()
  shut.clear()
  await release('/api/notifications')
  await loading
  assert.deepEqual(list(), [['club/fresh', false]])
})

test('a second ask that fails keeps the renamed list', async () => {
  await loadNotifications()
  await enter()
  await open('general')
  shut.add('/api/notifications')
  const loading = loadNotifications()
  await settle()
  await rename()
  await release('/api/notifications')
  await release('/api/notifications', 500)
  await loading
  await open('fresh')
  assert.equal(unread(), 0)
})

test('a list crossed by a rename never shows to the next account, nor after signing out', async () => {
  for (const next of ['bea', null]) {
    await signIn('ann')
    items = { ann: [row(3, 'club/old')], bea: [row(7, 'club/general')] }
    club = clubWith('old')
    await enter()
    shut.add('/api/notifications')
    void loadNotifications()
    await settle()
    await rename()
    await signIn(next)
    asked = []
    shut.clear()
    await release('/api/notifications')
    assert.equal(list(), undefined)
    assert.equal(asks('GET /api/notifications'), 0)
    await loadNotifications()
    assert.deepEqual(store.get(notificationsAtom)?.map((n) => n.id), next ? [7] : [])
    leaveRoom()
  }
})

test('a switch of account during the second ask shows nothing of the first', async () => {
  items.bea = [row(7, 'club/general')]
  await enter()
  shut.add('/api/notifications')
  void loadNotifications()
  await settle()
  await rename()
  await release('/api/notifications')
  await signIn('bea')
  void loadNotifications()
  await settle()
  await release('/api/notifications')
  assert.equal(list(), undefined)
  await release('/api/notifications')
  assert.deepEqual(store.get(notificationsAtom)?.map((n) => n.id), [7])
})

test('a channel renamed while its group was not open is read once the group is entered', async () => {
  await loadNotifications()
  club = clubWith('fresh')
  for (const n of items.ann!) if (n.channel === 'club/old') n.channel = 'club/fresh'
  assert.equal(unread(), 3)
  await enter()
  await open('fresh')
  assert.equal(unread(), 1)
  assert.equal(asks('GET /api/notifications'), 2)
})

test('entering a group whose channels all match asks for no list', async () => {
  await loadNotifications()
  await enter()
  assert.equal(asks('GET /api/notifications'), 1)
})

test('a row of a channel that is gone asks once for each entry, not again and again', async () => {
  items.ann!.push(row(5, 'club/gone'))
  await loadNotifications()
  await enter()
  await rename()
  assert.equal(asks('GET /api/notifications'), 2)
})

test('a rename heard before the group has loaded is not lost', async () => {
  await loadNotifications()
  shut.add('/api/groups/club?')
  await enter()
  await rename()
  shut.clear()
  await release('/api/groups/club?')
  assert.deepEqual(store.get(roomAtom)?.channels?.map((c) => c.name), ['general', 'fresh'])
  assert.deepEqual(store.get(channelRenamedAtom), { from: 'old', to: 'fresh' })
  await open('fresh')
  assert.equal(unread(), 1)
})

const inCall = async () => {
  store.set(voiceCallAtom, { ...IDLE, phase: 'connected', server: 'club', channel: 'talk' })
  await settle()
}

test('a muted channel renamed during a call elsewhere on the site stays muted', async () => {
  club.muted = ['old']
  yours = [{ name: 'club', badge: 'clb', color: '#f2cc60', muted: ['old'] }]
  await loadMyServers()
  await loadNotifications()
  await inCall()
  assert.equal(unread(), 1)
  await rename()
  assert.deepEqual(list()?.map(([where]) => where), ['club/fresh', 'club/fresh', 'club/general'])
  assert.deepEqual(store.get(myServersAtom)?.map((s) => s.muted), [['fresh']])
  assert.equal(unread(), 1)
})

test('a groups list read before a rename is asked for again', async () => {
  club.muted = ['old']
  yours = [{ name: 'club', badge: 'clb', color: '#f2cc60', muted: ['old'] }]
  await loadNotifications()
  await inCall()
  shut.add('/api/explore')
  void loadMyServers()
  await settle()
  yours = [{ name: 'club', badge: 'clb', color: '#f2cc60', muted: ['fresh'] }]
  await rename()
  shut.clear()
  await release('/api/explore')
  assert.deepEqual(store.get(myServersAtom)?.map((s) => s.muted), [['fresh']])
  assert.equal(asks('GET /api/explore'), 2)
})

test('the groups list is not asked for again once the account is gone', async () => {
  await inCall()
  shut.add('/api/explore')
  void loadMyServers()
  await settle()
  await rename()
  await signIn(null)
  shut.clear()
  await release('/api/explore')
  assert.equal(asks('GET /api/explore'), 1)
  assert.equal(store.get(myServersAtom), undefined)
})

const line = (id: string, where: string, more: object = {}) =>
  ({ id, from: 'bob', text: 'hi', verified: true, groups: [], at: 1, images: [], channel: where, ...more }) as never

test('lines that name their channel follow it', async () => {
  await enter()
  await open('old')
  const chat = serverChat('club')
  chat.addSealed('old', line('5-0', 'old', { sealed: {}, lock: 'locked' }))
  chat.addSealed('general', line('4-0', 'general', { sealed: {}, lock: 'locked' }))
  store.set(chat.resultsAtom, [line('5-0', 'old'), line('4-0', 'general')])
  store.set(chat.pendingAtom, [line('pending-1', 'old', { pending: 'sending' })])
  await rename()
  assert.equal(store.get(chat.channelAtom), 'fresh')
  assert.deepEqual(store.get(chat.visibleLinesAtom).map((l) => [l.id, l.channel]), [['5-0', 'fresh'], ['pending-1', 'fresh']])
  assert.deepEqual(store.get(chat.resultsAtom)?.map((l) => l.channel), ['fresh', 'general'])
  await open('general')
  await rename('fresh', 'again')
  await open('again')
  assert.deepEqual(store.get(chat.linesAtom).map((l) => l.channel), ['again'])
})

test('a hidden call window stays hidden when its channel is renamed', async () => {
  for (const onPage of [true, false]) {
    club = clubWith('talk')
    if (onPage) await enter()
    await inCall()
    hideVoicePip()
    await rename('talk', 'lounge')
    assert.equal(store.get(voiceCallAtom).channel, 'lounge')
    assert.equal(store.get(voicePipHiddenAtom), pipCallKey(store.get(voiceCallAtom)))
    store.set(voiceCallAtom, IDLE)
    leaveRoom()
  }
})
