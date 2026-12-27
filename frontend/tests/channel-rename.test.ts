import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

let topics: string[] = []
let rev = 0
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
  }
}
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
let readClub: typeof club | null = null
let items: Record<string, ReturnType<typeof row>[]> = {}
let yours: object[] = []
let pages: Record<string, { id: string; reactions?: object[] }[]> = {}
let shut = new Set<string>()
let held: { path: string; go: (status?: number) => void }[] = []
let asked: string[] = []

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  asked.push(`${init?.method ?? 'GET'} ${path}`)
  const body = path.startsWith('/api/groups/club?') ? club
    : path === '/api/notifications' ? { settings: SETTINGS, items: items[who] ?? [] }
    : path === '/api/dms' || path === '/api/groups' ? []
    : path === '/api/explore' ? { yours, discover: [] }
    : path.startsWith('/api/groups/club/messages') ? pages
    : path.includes('/search?') ? { lines: Object.entries(pages).flatMap(([where, lines]) => lines.map((one) => ({ ...one, channel: where }))) }
    : {}
  const answer = JSON.stringify(body)
  const kept = [...shut].find((start) => path.startsWith(start))
  const status = kept ? await new Promise<number>((done) => held.push({ path, go: (code = 200) => done(code) })) : 200
  const late = path.startsWith('/api/groups/club?') && readClub ? JSON.stringify(readClub) : answer
  return status === 200 ? new Response(late) : new Response('{"error":"down"}', { status })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { channelRenamesAtom, enterRoom, leaveRoom, reloadLines, reloadRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { channelAfter } = await import('../src/infra/room-changes.ts')
const { chatChannelAtom, chatShown, chatShownAtom, searchRoom, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { forgetMyServers, loadMyServers, myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts')
const { groupUnreadAtom } = await import('../src/infra/atoms/unread-atoms.ts')
const { IDLE, voiceCallAtom } = await import('../src/infra/atoms/voice-state.ts')
const { hideVoicePip, pipCallKey, voicePipHiddenAtom } = await import('../src/infra/atoms/voice-pip-atoms.ts')
const { callRoomAtom } = await import('../src/infra/atoms/call-room-atoms.ts')

const settle = () => new Promise((done) => setTimeout(done, 10))
const hear = async (frame: object) => {
  port.onmessage?.({ data: { kind: 'frame', frame } })
  await settle()
}
const link = (on: boolean) => {
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
  if (on) port.onmessage?.({ data: { kind: 'frame', frame: { type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] } } })
}
const rename = (from = 'old', to = 'fresh') => {
  club = { ...club, channels: club.channels.map((c) => (c.name === from ? { ...c, name: to } : c)), muted: club.muted.map((c) => (c === from ? to : c)) }
  pages = Object.fromEntries(Object.entries(pages).map(([where, lines]) => [where === from ? to : where, lines]))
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
  chatShown('club')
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
  pages = {}
  await signIn('ann')
  asked = []
})

afterEach(async () => {
  shut = new Set()
  readClub = null
  for (const one of held.splice(0)) one.go()
  store.set(voiceCallAtom, IDLE)
  store.set(chatChannelAtom, '')
  store.set(chatShownAtom, '')
  leaveRoom()
  await signIn(null)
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

const readElsewhere = (channel: string, id: number) => hear({ type: 'chat_read', name: 'ann', channel: `club/${channel}`, id })

test('on a page without the group open, a renamed channel read elsewhere leaves the bell', async () => {
  await loadNotifications()
  await rename()
  await rename('fresh', 'fresher')
  await readElsewhere('fresher', 3)
  assert.deepEqual(list(), [['club/fresher', true], ['club/fresher', true], ['club/general', false]])
  assert.equal(asks('GET /api/notifications'), 1)
})

test('on a page without the group open, swapped names keep each channel its own rows', async () => {
  await loadNotifications()
  await rename('old', 'tmp')
  await rename('general', 'old')
  await rename('tmp', 'general')
  await readElsewhere('general', 3)
  assert.deepEqual(list(), [['club/general', true], ['club/general', true], ['club/old', false]])
})

test('a line after a rename takes the place of the one that waited, whichever is heard first', async () => {
  for (const lineFirst of [false, true]) {
    await signIn('ann')
    items = { ann: [row(3, 'club/old'), row(2, 'club/old', 'mention'), row(1, 'club/general')] }
    await loadNotifications()
    const line = () => hear({ type: 'notification', ...row(9, 'club/fresh') })
    if (lineFirst) await line()
    await rename()
    if (!lineFirst) await line()
    assert.deepEqual(store.get(notificationsAtom)?.map((n) => [n.id, n.channel]), [[9, 'club/fresh'], [2, 'club/fresh'], [1, 'club/general']], `line first: ${lineFirst}`)
    assert.equal(unread(), 3)
  }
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
  assert.deepEqual(store.get(channelRenamesAtom), { server: 'club', renames: [{ from: 'old', to: 'fresh' }] })
  await open('fresh')
  assert.equal(unread(), 1)
})

const nameNow = (name: string) => channelAfter(name, store.get(channelRenamesAtom)?.renames ?? [])

test('two renames the page has not followed yet are followed as one', async () => {
  await enter()
  await rename()
  await rename('fresh', 'fresher')
  assert.equal(nameNow('old'), 'fresher')
})

test('a rename of another channel does not push out one that was not followed yet', async () => {
  await enter()
  await rename()
  await rename('general', 'lobby')
  assert.deepEqual(['old', 'general', 'talk'].map(nameNow), ['fresh', 'lobby', 'talk'])
})

test('a swap of names leads each channel to its own new name', async () => {
  await enter()
  await rename('old', 'tmp')
  await rename('general', 'old')
  await rename('tmp', 'general2')
  assert.deepEqual(['old', 'general'].map(nameNow), ['general2', 'old'])
})

test('a rename there and back leaves nothing to follow', async () => {
  await enter()
  await rename()
  await rename('fresh', 'old')
  assert.equal(nameNow('old'), 'old')
})

test('renames say their group and are forgotten when it is left', async () => {
  await enter()
  await rename()
  assert.equal(store.get(channelRenamesAtom)?.server, 'club')
  leaveRoom()
  assert.equal(store.get(channelRenamesAtom), null)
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

const CLUB = '/api/groups/club?'
const roomAsks = () => asked.filter((one) => one.startsWith(`GET ${CLUB}`)).length
const callNames = () => store.get(callRoomAtom)?.channels?.map((c) => c.name)
const without = (name: string) => ({ ...club, channels: club.channels.filter((c) => c.name !== name) })
const READ = ['before', 'after'] as const
const answerRead = (when: (typeof READ)[number], was: typeof club) => {
  readClub = when === 'before' ? was : club
}
const callLoading = async (...names: string[]) => {
  club = clubWith(...names)
  shut.add(CLUB)
  await inCall()
  assert.equal(roomAsks(), 1)
  return club
}
const land = async () => {
  shut.clear()
  await release(CLUB)
}

for (const when of READ) {
  test(`a voice channel renamed while its call loads keeps the call window, answer read ${when} it`, async () => {
    const was = await callLoading('talk')
    hideVoicePip()
    await rename('talk', 'lounge')
    assert.equal(store.get(voiceCallAtom).channel, 'lounge')
    assert.equal(store.get(voicePipHiddenAtom), pipCallKey(store.get(voiceCallAtom)))
    answerRead(when, was)
    await land()
    assert.deepEqual(callNames(), ['general', 'lounge'])
    assert.equal(roomAsks(), 1, 'the rename asks for nothing')
  })

  test(`a voice channel renamed while its call reloads keeps the call window, answer read ${when} it`, async () => {
    club = clubWith('talk')
    await inCall()
    const was = club
    shut.add(CLUB)
    link(false)
    link(true)
    await settle()
    assert.equal(roomAsks(), 2)
    await rename('talk', 'lounge')
    answerRead(when, was)
    await land()
    assert.equal(store.get(voiceCallAtom).channel, 'lounge')
    assert.deepEqual(callNames(), ['general', 'lounge'])
    assert.equal(roomAsks(), 2)
  })

  test(`names that move along while a call loads end where they went, answer read ${when} it`, async () => {
    const was = await callLoading('talk', 'side')
    await rename('talk', 'lounge')
    await rename('side', 'talk')
    answerRead(when, was)
    await land()
    assert.equal(store.get(voiceCallAtom).channel, 'lounge')
    assert.deepEqual(callNames(), ['general', 'lounge', 'talk'])
  })

  test(`a channel deleted while a call loads is gone, answer read ${when} it`, async () => {
    const was = await callLoading('talk', 'side')
    club = without('side')
    await hear({ type: 'group', group: 'club', what: 'unchannel', channel: 'side' })
    answerRead(when, was)
    await land()
    assert.deepEqual(callNames(), ['general', 'talk'])
  })

  test(`a call that takes a deleted channel's name while it loads keeps its window, answer read ${when} it`, async () => {
    const was = await callLoading('talk', 'side')
    club = without('side')
    await hear({ type: 'group', group: 'club', what: 'unchannel', channel: 'side' })
    await rename('talk', 'side')
    answerRead(when, was)
    await land()
    assert.equal(store.get(voiceCallAtom).channel, 'side')
    assert.deepEqual(callNames(), ['general', 'side'])
  })
}

test('a channel deleted and made again while a call loads stays', async () => {
  await callLoading('talk', 'side')
  await hear({ type: 'group', group: 'club', what: 'unchannel', channel: 'side' })
  await hear({ type: 'group', group: 'club', what: 'channel', channel: channel('side') })
  await land()
  assert.deepEqual(callNames(), ['general', 'talk', 'side'])
})

test('a rename after a call failed to load asks for the group once more', async () => {
  await callLoading('talk')
  shut.clear()
  await release(CLUB, 500)
  assert.equal(callNames(), undefined)
  await rename('talk', 'lounge')
  assert.equal(roomAsks(), 2)
  assert.deepEqual(callNames(), ['general', 'lounge'])
})

test('a call room crossed by a rename never lands after signing out, nor on the next account', async () => {
  for (const next of ['bea', null]) {
    for (const status of [200, 500]) {
      await signIn('ann')
      asked = []
      const was = await callLoading('talk')
      await rename('talk', 'lounge')
      await signIn(next)
      store.set(voiceCallAtom, IDLE)
      if (next) {
        club = clubWith('talk', 'hers')
        await inCall()
        assert.equal(roomAsks(), 2)
      }
      const hers = club
      readClub = was
      await release(CLUB, status)
      assert.equal(callNames(), undefined)
      if (next) {
        readClub = hers
        await land()
        assert.deepEqual(callNames(), ['general', 'talk', 'hers'])
      }
      readClub = null
      shut.clear()
      store.set(voiceCallAtom, IDLE)
    }
  }
})

const marked = (...ids: [string, string][]) => ({
  ...clubWith(),
  channels: [{ ...channel('general', true), uid: 'c-general' }, ...ids.map(([name, uid]) => ({ ...channel(name), uid }))]
})
const callName = () => store.get(voiceCallAtom).channel
const reconnect = async (missed: () => void) => {
  link(false)
  missed()
  link(true)
  await settle()
}
const inMarkedCall = async (onPage: boolean, ...ids: [string, string][]) => {
  club = marked(['talk', 'c-1'], ...ids)
  if (onPage) await enter()
  await inCall()
  hideVoicePip()
  asked = []
}
const windowStays = (name: string) => {
  assert.equal(callName(), name)
  assert.ok(callNames()?.includes(name))
  assert.equal(store.get(voicePipHiddenAtom), pipCallKey(store.get(voiceCallAtom)))
}
const nameHeard = (from: string, to: string) => hear({ type: 'group', group: 'club', what: 'channel_renamed', channel: from, name: to })
const goneHeard = (name: string) => hear({ type: 'group', group: 'club', what: 'unchannel', channel: name })

for (const onPage of [true, false]) {
  const where = onPage ? 'on the group page' : 'elsewhere on the site'

  test(`a voice channel renamed while the link is down keeps the call window ${where}`, async () => {
    await inMarkedCall(onPage)
    await reconnect(() => (club = marked(['lounge', 'c-1'])))
    windowStays('lounge')
    assert.equal(roomAsks(), 1)
    await reconnect(() => (club = marked(['den', 'c-1'])))
    windowStays('den')
    assert.equal(roomAsks(), 2)
  })

  test(`the call follows its own channel when another takes the old name while the link is down, ${where}`, async () => {
    await inMarkedCall(onPage)
    await reconnect(() => (club = marked(['talk', 'c-2'], ['lounge', 'c-1'])))
    windowStays('lounge')
  })

  test(`a voice channel deleted while the link is down still ends the call window ${where}`, async () => {
    await inMarkedCall(onPage, ['side', 'c-2'])
    await reconnect(() => (club = marked(['side', 'c-2'])))
    assert.equal(callName(), 'talk')
    assert.deepEqual(callNames(), ['general', 'side'])
    assert.equal(roomAsks(), 1)
  })

  test(`an answer whose channels have no id leaves the call as it was ${where}`, async () => {
    await inMarkedCall(onPage)
    await reconnect(() => (club = clubWith('talk')))
    windowStays('talk')
    await reconnect(() => (club = clubWith('lounge')))
    assert.equal(callName(), 'talk')
  })

  for (const [how, renames] of [['', false], ['renamed and then ', true]] as const) {
    test(`a voice channel ${how}deleted while the group reloads still ends the call window ${where}`, async () => {
      await inMarkedCall(onPage)
      shut.add(CLUB)
      await reconnect(() => undefined)
      const was = club
      if (renames) await nameHeard('talk', 'lounge')
      await goneHeard(renames ? 'lounge' : 'talk')
      club = marked()
      readClub = was
      await release(CLUB)
      readClub = null
      if (onPage && renames) await release(CLUB)
      assert.equal(callName(), renames ? 'lounge' : 'talk')
      assert.deepEqual(callNames(), ['general'])
    })
  }

  for (const when of READ) {
    test(`a rename missed and one heard while the group reloads both reach the call ${where}, answer read ${when} the second`, async () => {
      await inMarkedCall(onPage)
      shut.add(CLUB)
      const missed = marked(['side', 'c-1'])
      await reconnect(() => (club = missed))
      club = marked(['lounge', 'c-1'])
      await nameHeard('side', 'lounge')
      readClub = when === 'before' ? missed : club
      await release(CLUB)
      readClub = null
      if (onPage) await release(CLUB)
      windowStays('lounge')
      assert.equal(roomAsks(), onPage ? 2 : 1)
    })
  }

  for (const [step, read] of [
    ['before them', marked(['talk', 'c-1'], ['side', 'c-2'])],
    ['after the first', marked(['talk', 'c-1'], ['attic', 'c-2'])],
    ['after the second', marked(['talk', 'c-1'])],
    ['after them', marked(['side', 'c-1'])]
  ] as const) {
    test(`three channel changes inside one load keep the call window ${where}, answer read ${step}`, async () => {
      await inMarkedCall(onPage, ['side', 'c-2'])
      shut.add(CLUB)
      await reconnect(() => undefined)
      await nameHeard('side', 'attic')
      await goneHeard('attic')
      await nameHeard('talk', 'side')
      club = marked(['side', 'c-1'])
      readClub = read
      await release(CLUB)
      readClub = null
      if (onPage) await release(CLUB)
      windowStays('side')
      assert.deepEqual(callNames(), ['general', 'side'])
      assert.equal(roomAsks(), onPage ? 2 : 1)
    })
  }
}

test('three channel changes inside the first load of a call keep its window', async () => {
  club = marked(['talk', 'c-1'], ['side', 'c-2'])
  shut.add(CLUB)
  store.set(voiceCallAtom, { ...IDLE, phase: 'connected', server: 'club', channel: 'talk', channelUid: 'c-1' })
  await settle()
  hideVoicePip()
  await nameHeard('side', 'attic')
  await goneHeard('attic')
  await nameHeard('talk', 'side')
  readClub = marked(['side', 'c-1'])
  await land()
  windowStays('side')
  assert.equal(roomAsks(), 1)
})

test('people in the call stay in it when its channel moves onto a deleted name while the group reloads', async () => {
  const sits = (name: string) => ({ name, uid: `u-${name}`, since: 1, avatar: null })
  await inMarkedCall(false, ['side', 'c-2'])
  shut.add(CLUB)
  await reconnect(() => undefined)
  await goneHeard('side')
  await nameHeard('talk', 'side')
  readClub = { ...marked(['talk', 'c-1'], ['side', 'c-2']), voice: { talk: [sits('ann'), sits('bob')], side: [sits('cy')] } } as never
  await release(CLUB)
  windowStays('side')
  assert.deepEqual(store.get(callRoomAtom)?.voice?.side?.map((p) => p.name), ['ann', 'bob'])
})

test('a call on its group page takes the new name from the page before the rename is heard', async () => {
  await inMarkedCall(true)
  club = marked(['lounge', 'c-1'])
  await reloadRoom()
  await settle()
  windowStays('lounge')
  await nameHeard('talk', 'lounge')
  windowStays('lounge')
})

test('a missed rename read for one account never moves the call of the next, nor comes back after signing out', async () => {
  for (const next of ['bea', null]) {
    for (const status of [200, 500]) {
      await signIn('ann')
      await inMarkedCall(false)
      shut.add(CLUB)
      const missed = marked(['lounge', 'c-1'])
      await reconnect(() => (club = missed))
      await signIn(next)
      store.set(voiceCallAtom, IDLE)
      if (next) {
        club = marked(['talk', 'c-1'], ['hers', 'c-3'])
        await inCall()
      }
      readClub = missed
      await release(CLUB, status)
      assert.equal(callNames(), undefined)
      assert.equal(callName(), next ? 'talk' : '')
      readClub = null
      shut.clear()
      if (next) {
        await release(CLUB)
        assert.deepEqual(callNames(), ['general', 'talk', 'hers'])
      }
      assert.equal(callName(), next ? 'talk' : '')
      store.set(voiceCallAtom, IDLE)
    }
  }
})

const LINES = '/api/groups/club/messages'
const SEARCH = '/chat/club/'
const said = (id: string, more: object = {}) => ({ id, from: 'bob', text: `line ${id}`, verified: true, groups: [], at: Number.parseInt(id), images: [], ...more })
const linesAsked = () => asked.filter((one) => one.startsWith(`GET ${LINES}`)).length
const searches = () => asked.filter((one) => one.includes('/search?')).map((one) => decodeURIComponent(one.replace('GET /chat/club/', '')))
const loaded = () => store.get(serverChat('club').loadedAtom)
const shown = async (name: string) => {
  await open(name)
  return store.get(serverChat('club').linesAtom).map((l) => l.id)
}
const hits = () => store.get(serverChat('club').resultsAtom)?.map((l) => [l.id, l.channel])
const frame = (type: string, where: string, more: object = {}) => hear({ type, topic: `chat:club/${where}`, ...more })
const makeOld = async () => {
  pages = { ...pages, old: [] }
  club = { ...club, channels: [...club.channels, channel('old')] }
  await hear({ type: 'group', group: 'club', what: 'channel', channel: channel('old') })
}
const chatClosed = () => new Promise((done) => setTimeout(done, 120))
const enterWaiting = async () => {
  await chatClosed()
  pages = { general: [said('1-0')], old: [said('2-0'), said('3-0')] }
  shut.add(LINES)
  await enter()
  await open('old')
}
const enterLoaded = async () => {
  await chatClosed()
  pages = { general: [said('1-0')], old: [said('2-0'), said('3-0')] }
  await enter()
  await open('old')
  asked = []
}

test('a channel renamed while its lines load shows them under the new name', async () => {
  await enterWaiting()
  await rename()
  assert.equal(linesAsked(), 1)
  shut.clear()
  await release(LINES)
  assert.equal(linesAsked(), 2)
  assert.equal(loaded(), true)
  assert.deepEqual(await shown('fresh'), ['2-0', '3-0'])
  assert.deepEqual(await shown('general'), ['1-0'])
  assert.deepEqual(await shown('old'), [])
})

test('a new channel under the old name never gets the lines of the renamed one', async () => {
  await enterWaiting()
  await rename()
  await makeOld()
  shut.clear()
  await release(LINES)
  assert.deepEqual(await shown('old'), [])
  assert.deepEqual(await shown('fresh'), ['2-0', '3-0'])
})

test('two renames while the lines load ask once more', async () => {
  await enterWaiting()
  await rename()
  await rename('fresh', 'again')
  shut.clear()
  await release(LINES)
  assert.equal(linesAsked(), 2)
  assert.deepEqual(await shown('again'), ['2-0', '3-0'])
  assert.deepEqual(await shown('fresh'), [])
  assert.deepEqual(await shown('old'), [])
})

test('two channels that swap names while the lines load keep their own lines', async () => {
  await enterWaiting()
  await rename('general', 'spare')
  await rename('old', 'general')
  await rename('spare', 'old')
  shut.clear()
  await release(LINES)
  assert.deepEqual(await shown('general'), ['2-0', '3-0'])
  assert.deepEqual(await shown('old'), ['1-0'])
})

test('a rename during the second ask asks a third time', async () => {
  await enterWaiting()
  await rename()
  await release(LINES)
  assert.equal(loaded(), false)
  await rename('fresh', 'again')
  shut.clear()
  await release(LINES)
  assert.equal(linesAsked(), 3)
  assert.deepEqual(await shown('again'), ['2-0', '3-0'])
  assert.deepEqual(await shown('fresh'), [])
})

test('a deletion and a reaction heard during either ask still hold', async () => {
  await enterWaiting()
  await frame('delete', 'old', { id: '2-0' })
  pages.old = [said('3-0'), said('4-0')]
  await rename()
  await release(LINES)
  await frame('delete', 'fresh', { id: '4-0' })
  await frame('react', 'fresh', { id: '3-0', emoji: '🔥', who: 'cat', on: true })
  shut.clear()
  await release(LINES)
  assert.deepEqual(await shown('fresh'), ['3-0'])
  assert.deepEqual(store.get(serverChat('club').linesAtom)[0]?.reactions, [{ emoji: '🔥', count: 1, who: ['cat'] }])
})

test('a second ask for the lines that is refused still ends the wait', async () => {
  await enterWaiting()
  await rename()
  await release(LINES)
  assert.equal(loaded(), false)
  await release(LINES, 403)
  assert.equal(loaded(), true)
})

test('a second ask for the lines that finds the server down is asked again', async () => {
  await enterWaiting()
  await rename()
  await release(LINES)
  await release(LINES, 503)
  assert.equal(loaded(), false)
  shut.clear()
  await new Promise((done) => setTimeout(done, 3_000))
  assert.equal(loaded(), true)
  assert.deepEqual(await shown('fresh'), ['2-0', '3-0'])
})

test('lines asked for twice before a rename are asked for once more, not twice', async () => {
  await enterWaiting()
  reloadLines()
  await settle()
  assert.equal(linesAsked(), 2)
  await rename()
  shut.clear()
  await release(LINES)
  await release(LINES)
  assert.equal(linesAsked(), 3)
  assert.deepEqual(await shown('fresh'), ['2-0', '3-0'])
  assert.deepEqual(await shown('old'), [])
})

test('a rename heard before the group has loaded files no lines under the old name', async () => {
  shut.add('/api/groups/club?')
  await enterWaiting()
  await rename()
  shut.clear()
  await release('/api/groups/club?')
  while (held.length > 0) await release(LINES)
  assert.deepEqual(await shown('fresh'), ['2-0', '3-0'])
  assert.deepEqual(await shown('old'), [])
})

test('a channel renamed while a hole is filled gets the missing lines', async () => {
  await enterLoaded()
  pages.old!.push(said('4-0'))
  shut.add(LINES)
  await frame('gap', 'old')
  await rename()
  await makeOld()
  shut.clear()
  await release(LINES)
  assert.equal(linesAsked(), 2)
  assert.deepEqual(await shown('fresh'), ['2-0', '3-0', '4-0'])
  assert.deepEqual(await shown('old'), [])
})

test('a channel renamed while a hole is filled loses the lines deleted meanwhile', async () => {
  await enterLoaded()
  pages.old = [said('2-0'), said('4-0')]
  shut.add(LINES)
  await frame('gap', 'old')
  await rename()
  shut.clear()
  await release(LINES)
  assert.deepEqual(await shown('fresh'), ['2-0', '4-0'])
})

test('a channel renamed while reactions are read again wears the new ones', async () => {
  await enterLoaded()
  link(true)
  await settle()
  pages.old = [said('2-0'), said('3-0', { reactions: [{ emoji: '🔥', count: 1, who: ['cat'] }] })]
  asked = []
  shut.add(LINES)
  link(false)
  link(true)
  await settle()
  assert.equal(linesAsked(), 1)
  await rename()
  shut.clear()
  await release(LINES)
  assert.equal(linesAsked(), 2)
  await open('fresh')
  assert.equal(store.get(serverChat('club').linesAtom).at(-1)?.reactions?.length, 1)
  assert.deepEqual(await shown('old'), [])
})

test('a search running at a rename shows its hits under the new name', async () => {
  await enterLoaded()
  shut.add(SEARCH)
  const searching = searchRoom('line')
  await rename()
  await makeOld()
  shut.clear()
  await release(SEARCH)
  await searching
  assert.deepEqual(searches(), ['old/search?q=line', 'fresh/search?q=line'])
  assert.deepEqual(hits(), [['1-0', 'general'], ['2-0', 'fresh'], ['3-0', 'fresh']])
})

test('a search kept to one channel follows its rename', async () => {
  await enterLoaded()
  shut.add(SEARCH)
  const searching = searchRoom('line in:old channel:#Old older')
  await rename()
  shut.clear()
  await release(SEARCH)
  await searching
  assert.equal(searches()[1], 'fresh/search?q=line in:fresh channel:#fresh older')
})

test('a search refused because its channel was just renamed is asked again', async () => {
  await enterLoaded()
  shut.add(SEARCH)
  const searching = searchRoom('line')
  await rename()
  shut.clear()
  await release(SEARCH, 404)
  await searching
  assert.equal(hits()?.length, 3)
  assert.equal(store.get(serverChat('club').noticeAtom), null)
})

test('a search crossed by a rename never covers a newer one', async () => {
  await enterLoaded()
  shut.add(SEARCH)
  const first = searchRoom('line')
  await rename()
  shut.clear()
  await searchRoom('other')
  await release(SEARCH)
  await first
  assert.deepEqual(searches(), ['old/search?q=line', 'fresh/search?q=other'])
  assert.equal(store.get(serverChat('club').resultsForAtom), 'other')
})

test('a search crossed by a rename is not asked again once the group is left', async () => {
  await enterLoaded()
  shut.add(SEARCH)
  const searching = searchRoom('line')
  await rename()
  leaveRoom()
  await chatClosed()
  shut.clear()
  await release(SEARCH)
  await searching
  assert.equal(searches().length, 1)
})

test('a rename with nothing running asks for nothing', async () => {
  await enterLoaded()
  await searchRoom('line')
  asked = []
  await rename()
  await rename('fresh', 'again')
  assert.deepEqual(asked.filter((one) => one.startsWith('GET')), [])
  assert.deepEqual(await shown('again'), ['2-0', '3-0'])
})

test('lines read ahead of a rename are not used once the group is entered', async () => {
  await chatClosed()
  pages = { general: [said('1-0')], old: [said('2-0')] }
  const { prefetchRoute } = await import('../src/infra/prefetch.ts')
  location.href = 'http://local/'
  prefetchRoute('/groups/club')
  await settle()
  assert.equal(linesAsked(), 1)
  await rename()
  await enter()
  assert.deepEqual(await shown('fresh'), ['2-0'])
  assert.deepEqual(await shown('old'), [])
  location.href = 'http://local/groups/club'
})

test('what was read before a rename the link missed is marked in that channel, never in the one that took its name', async () => {
  club = marked(['old', 'c-1'], ['side', 'c-2'])
  items.ann = []
  await loadNotifications()
  await enter()
  await open('old')
  await hear({ type: 'notification', ...row(9, 'club/old') })
  await hear({ type: 'notification', ...row(10, 'club/old', 'mention') })
  assert.equal(asks('PUT /api/groups/club/channels/old/read'), 1)
  assert.equal(unread(), 0)
  asked = []
  await reconnect(() => {
    club = marked(['fresh', 'c-1'], ['old', 'c-2'])
    items.ann = [row(10, 'club/fresh', 'mention'), row(8, 'club/old')]
  })
  await settle()
  assert.equal(store.get(chatChannelAtom), 'fresh')
  assert.deepEqual(asked.filter((one) => one.startsWith('PUT')).map((one) => one.split('/')[5]), [])
  assert.deepEqual(list(), [['club/fresh', true], ['club/old', false]])
  assert.equal(unread(), 1)
  await new Promise((done) => setTimeout(done, 2_100))
  assert.deepEqual(asked.filter((one) => one.startsWith('PUT')), ['PUT /api/groups/club/channels/fresh/read'])
  assert.equal(unread(), 1)
})

for (const [what, next] of [['taken', ['fresh', 'c-1', 'old', 'c-2']], ['swapped', ['side', 'c-1', 'old', 'c-2']]] as const)
  test(`the bell answers before the group after the link was away and the name was ${what}: the other channel stays unread`, async () => {
    club = marked(['old', 'c-1'], ['side', 'c-2'])
    items.ann = []
    await loadNotifications()
    await enter()
    await open('old')
    asked = []
    shut.add(CLUB)
    await reconnect(() => {
      club = marked([next[0], next[1]], [next[2], next[3]])
      items.ann = [row(12, `club/${next[0]}`), row(11, 'club/old')]
    })
    assert.equal(asked.filter((one) => one.startsWith('PUT')).length, 0)
    await land()
    assert.equal(store.get(chatChannelAtom), next[0])
    assert.deepEqual(list(), [[`club/${next[0]}`, true], ['club/old', false]])
    assert.equal(unread(), 1)
    assert.deepEqual(asked.filter((one) => one.startsWith('PUT')), [`PUT /api/groups/club/channels/${next[0]}/read`])
  })

test('the bell answers before the group and nothing was renamed: the open channel reads as read at once, and is told once the group is there', async () => {
  for (const status of [200, 503]) {
    club = marked(['old', 'c-1'])
    items.ann = []
    await signIn('ann')
    await loadNotifications()
    await enter()
    await open('old')
    asked = []
    shut.add(CLUB)
    await reconnect(() => (items.ann = [row(12, 'club/old')]))
    assert.equal(unread(), 0)
    assert.equal(asks('PUT /api/groups/club/channels/old/read'), 0)
    shut.clear()
    await release(CLUB, status)
    assert.equal(unread(), 0)
    assert.equal(asks('PUT /api/groups/club/channels/old/read'), 1, `the group answers ${status}`)
    leaveRoom()
  }
})

test('what was read while the group was in doubt is told for no other account', async () => {
  club = marked(['old', 'c-1'])
  items = { ann: [], bea: [row(20, 'club/old')] }
  await loadNotifications()
  await enter()
  await open('old')
  shut.add(CLUB)
  await reconnect(() => (items.ann = [row(12, 'club/old')]))
  asked = []
  await signIn('bea')
  leaveRoom()
  await land()
  assert.deepEqual(asked.filter((one) => one.startsWith('PUT')), [])
})

test('a rename heard while the group is in doubt takes what was read along', async () => {
  club = marked(['old', 'c-1'])
  items.ann = []
  await loadNotifications()
  await enter()
  await open('old')
  asked = []
  shut.add(CLUB)
  await reconnect(() => (items.ann = [row(12, 'club/old')]))
  await rename()
  shut.clear()
  while (held.length) await release(CLUB)
  assert.equal(unread(), 0)
  assert.deepEqual(asked.filter((one) => one.startsWith('PUT')), ['PUT /api/groups/club/channels/fresh/read'])
})
