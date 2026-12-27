import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })

const nothing = () => undefined
const at = { left: 0, top: 60, right: 390, bottom: 760 }
const element = { parentElement: null, style: { zIndex: 'auto', visibility: 'visible' }, contains: () => false, closest: () => ({}), querySelectorAll: (): unknown[] => [], getBoundingClientRect: () => at }
const lines = () => ({ ...element, dataset: { channel: store.get(chatChannelAtom) }, querySelector: () => null, querySelectorAll: () => [element] }) as unknown as HTMLElement
let covers: (typeof element)[] = []
const page = Object.assign(new EventTarget(), { visibilityState: 'visible', fullscreenElement: null, querySelectorAll: () => covers })
const win = new EventTarget()
const localStorage = { getItem: () => null, setItem: nothing, removeItem: nothing }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerWidth: 390, innerHeight: 844, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, {
  addEventListener: win.addEventListener.bind(win),
  removeEventListener: win.removeEventListener.bind(win),
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  getComputedStyle: (el: typeof element) => el.style
})
const port = { onmessage: null as ((e: { data: object }) => void) | null, start: nothing, close: nothing, postMessage: nothing }
Object.assign(globalThis, { SharedWorker: class { port = port } })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const group = {
  name: 'club', badge: 'club', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [], channels: ['general', 'memes'].map((name) => ({ name, about: '', home: name === 'general' })), roster: [], roster_next: null, holders: {}, muted: []
}
const said = (id: number, from = 'bob', to = 'ann') => ({ id, from, to, text: 'words', at: id, images: [], reply: null })
const person = (name: string) => ({ id: `u-${name}`, name, avatar: null, verified: true, bio: '', presence: 'online', unread: 0, last: said(1, name) })

type Fails = 'cut' | { status: number; body?: object }
interface Put { chat: string; id: number; by: string; at: number; keepalive: boolean }
let puts: Put[] = []
let order: string[] = []
let fails: Fails | null = null
let putGate: Promise<void> | null = null
let whoFails = false
let down: string[] = []
let listed: Record<string, number> = {}
interface Notice { id: number; channel: string; read: boolean; from?: string }
let saved: Notice[] = []
let inboxAsks: string[] = []
let bellMarks = 0
let inboxGate: Promise<void> | null = null
let inboxFails: Fails | null = null
const noticeOf = ({ id, channel, read, from = 'bob' }: Notice) => ({ id, kind: channel === from ? 'dm' : 'chat', name: from, actor: `u-${from}`, verified: true, avatar: null, at: id, read, text: 'hi', session: null, channel: channel === from ? null : channel })
const cutBy = (signal?: AbortSignal | null) => (signal ? new Promise<never>((_, cut) => signal.addEventListener('abort', () => cut(signal.reason as Error))) : new Promise<never>(nothing))
const saveRead = (channel: string, upTo: number) => void (saved = saved.map((n) => (n.channel === channel && n.id <= upTo ? { ...n, read: true } : n)))

globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
  const path = decodeURIComponent(input)
  const chat = /^\/api\/(?:dm\/(\w+)|groups\/(\w+)\/channels\/(\w+))\/read$/.exec(path)
  if (chat) {
    const { id } = JSON.parse(String(init.body ?? '{"id":0}')) as { id: number }
    const by = (init.headers as Record<string, string>)['x-page-account']!
    puts.push({ chat: chat[1] ?? `${chat[2]}/${chat[3]}`, id, by, at: Date.now() - began, keepalive: init.keepalive === true })
    order.push(`read ${id}`)
    const fail = down.includes(puts.at(-1)!.chat) ? { status: 503 } : fails
    await Promise.race([putGate, cutBy(init.signal)])
    if (fail === 'cut') throw new TypeError('Failed to fetch')
    if (!fail) saveRead(chat[1] ?? `${chat[2]}/${chat[3]}`, id)
    return fail ? Response.json(fail.body ?? { error: 'no' }, { status: fail.status }) : new Response(null, { status: 204 })
  }
  if (path === '/api/notifications/read') {
    bellMarks += 1
    const fail = fails
    await putGate
    if (fail === 'cut') throw new TypeError('Failed to fetch')
    if (fail) return Response.json({ error: 'no' }, { status: fail.status })
    saved = saved.map((n) => ({ ...n, read: true }))
    return new Response(null, { status: 204 })
  }
  if (path === '/api/logout') {
    order.push('logout')
    return new Response(null, { status: 204 })
  }
  if (path === '/api/me' && whoFails) throw new TypeError('Failed to fetch')
  const me = store.get(meAtom) ?? null
  if (path === '/api/notifications') {
    inboxAsks.push(me ?? '')
    const items = me === 'ann' ? saved.map(noticeOf).toSorted((a, b) => b.id - a.id) : []
    const fail = inboxFails
    await Promise.race([inboxGate, cutBy(init.signal)])
    if (fail === 'cut') throw new TypeError('Failed to fetch')
    return fail ? Response.json({ error: 'down' }, { status: fail.status }) : Response.json({ settings: {}, items })
  }
  const answer = path.startsWith('/api/groups/club?') ? group
    : path === '/api/me' ? { name: me }
    : path.includes('/messages') ? { general: [], memes: [] }
    : path === '/api/explore' ? { yours: [], discover: [] }
    : path === '/api/dms' ? (me ? ['bob', 'cat'].map((name) => ({ ...person(name), unread: listed[name] ?? 0 })) : [])
    : path.startsWith('/api/dm/') ? { name: path.slice(8), friends: true, lines: [said(1, path.slice(8), me ?? '')] }
    : path === '/api/groups' ? []
    : {}
  return Response.json(answer)
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { logout, meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { chatChannelAtom, chatShown, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { closeAllDms, dmsAtom, dmsShown, hideDms, loadDms, openDmWith, selectDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { closeNotifications, forgetNotifications, loadNotifications, markNotificationsRead, notificationsAtom, notificationsFailedAtom, notificationsOpenAtom } = await import('../src/infra/atoms/notification-atoms.ts')

const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}
const pass = async (ms: number, step = 50) => {
  for (let gone = 0; gone < ms; gone += step) {
    mock.timers.tick(step)
    await settle()
  }
}
const hear = async (frame: object) => {
  port.onmessage?.({ data: { kind: 'frame', frame } })
  await settle()
}
const notice = (id: number, channel: string) => {
  const row = { id, channel, read: false }
  saved = [row, ...saved.filter((n) => n.read || n.channel !== channel)]
  return hear({ type: 'notification', ...noticeOf(row), read: undefined })
}
const bell = () => (store.get(notificationsAtom) ?? []).filter((n) => !n.read).map((n) => n.id)
const of = (chat: string) => puts.filter((put) => put.chat === chat)
const ids = (chat: string) => of(chat).map((put) => put.id)
async function signIn(name: string | null) {
  store.set(meAtom, name)
  forgetNotifications()
  closeAllDms()
  await loadNotifications()
  await loadDms()
}

let began = Date.now()
let leave: (() => void)[] = []

interface Chat { name: string; show: () => Promise<void>; line: (id: number) => Promise<void>; close: () => void; elsewhere: (id: number) => Promise<void>; unread: () => number }
const CHATS: Chat[] = [
  {
    name: 'bob',
    show: async () => {
      leave.push(dmsShown(lines))
      openDmWith('bob')
      await settle()
    },
    line: (id) => hear({ type: 'dm', ...said(id) }),
    close: hideDms,
    elsewhere: (id) => hear({ type: 'dm_read', name: 'ann', peer: 'bob', id }),
    unread: () => store.get(dmsAtom).find((d) => d.name === 'bob')?.unread ?? 0
  },
  {
    name: 'club/general',
    show: async () => {
      enterRoom('club')
      await settle()
      serverChat('club').showChannel('general')
      leave.push(chatShown('club', lines))
      await settle()
    },
    line: (id) => notice(id, 'club/general'),
    close: () => leave.splice(0).forEach((away) => away()),
    elsewhere: (id) => hear({ type: 'chat_read', name: 'ann', channel: 'club/general', id }),
    unread: () => bell().length
  }
]
const [bob, club] = CHATS as [Chat, Chat]

async function shown(...chats: Chat[]) {
  for (const chat of chats) await chat.show()
  await pass(2500)
  puts = []
  order = []
  inboxAsks = []
  bellMarks = 0
  began = Date.now()
}
async function burst(count: number, gap: number, ...chats: Chat[]) {
  for (let id = 101; id <= 100 + count; id++) {
    for (const chat of chats) await chat.line(id)
    await pass(gap, gap)
  }
}

startEvents()
port.onmessage?.({ data: { kind: 'phase', phase: 'closed' } })
after(() => {
  mock.timers.reset()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

beforeEach(async () => {
  covers = []
  page.visibilityState = 'visible'
  ;[fails, putGate, whoFails, down, listed] = [null, null, false, [], {}]
  ;[saved, inboxGate, inboxFails] = [[], null, null]
  await signIn('ann')
})
afterEach(async () => {
  fails = null
  inboxFails = null
  down = []
  store.set(viewerUnsureAtom, false)
  for (const away of leave.splice(0)) away()
  hideDms()
  leaveRoom()
  await signIn(null)
  await pass(3000)
})

for (const chat of CHATS) {
  test(`${chat.name}: 100 lines in 7 seconds are read with a few requests, the first at once and the last with the newest line`, async () => {
    await shown(chat)
    await burst(100, 70, chat)
    await pass(3000)
    const sent = of(chat.name)
    assert.ok(sent.length >= 2 && sent.length <= 6, `${sent.length} requests`)
    assert.deepEqual([sent[0]!.id, sent[0]!.at], [101, 0])
    assert.equal(sent.at(-1)!.id, 200)
    assert.deepEqual(ids(chat.name), ids(chat.name).toSorted((a, b) => a - b))
    assert.ok(sent.every((put, i) => i === 0 || put.at - sent[i - 1]!.at <= 2100), 'another device waits about two seconds at most')
    assert.equal(chat.unread(), 0)
    assert.ok(sent.every((put) => put.keepalive))
  })

  test(`${chat.name}: one line is read once, at once`, async () => {
    await shown(chat)
    await chat.line(101)
    await pass(5000)
    assert.deepEqual(of(chat.name).map(({ id, at }) => [id, at]), [[101, 0]])
  })

  for (const [what, go] of [
    ['the chat is closed', chat.close],
    ['the tab is hidden', () => {
      page.visibilityState = 'hidden'
      page.dispatchEvent(new Event('visibilitychange'))
    }],
    ['the page goes away', () => win.dispatchEvent(new Event('pagehide'))]
  ] as const)
    test(`${chat.name}: what is left is read when ${what}`, async () => {
      await shown(chat)
      await burst(3, 50, chat)
      assert.deepEqual(ids(chat.name), [101])
      go()
      await settle()
      assert.deepEqual(ids(chat.name), [101, 103])
      await pass(5000)
      assert.deepEqual(ids(chat.name), [101, 103])
    })

  test(`${chat.name}: a chat opened again right after it was closed is read at once`, async () => {
    await shown(chat)
    await burst(3, 50, chat)
    chat.close()
    await settle()
    await chat.line(104)
    assert.equal(chat.unread(), 1)
    await chat.show()
    assert.deepEqual(ids(chat.name), [101, 103, 104])
    assert.equal(chat.unread(), 0)
  })

  test(`${chat.name}: what is left when something covers the chat is read, and the line that comes under the cover is not`, async () => {
    await shown(chat)
    await burst(3, 50, chat)
    covers = [element]
    await chat.line(104)
    await pass(4000)
    assert.deepEqual(ids(chat.name), [101, 103])
    await chat.elsewhere(103)
    assert.equal(chat.unread(), 1)
    covers = []
    await pass(3000)
    assert.deepEqual(ids(chat.name), [101, 103, 104])
    assert.equal(chat.unread(), 0)
  })

  test(`${chat.name}: another account is never told what the last one read, also with a request on its way`, async () => {
    await shown(chat)
    let come = nothing as () => void
    putGate = new Promise((done) => (come = done))
    fails = 'cut'
    await burst(3, 50, chat)
    await signIn('bea')
    come()
    ;[putGate, fails] = [null, null]
    await pass(10_000)
    assert.deepEqual(puts.map(({ id, by }) => [id, by]), [[101, 'ann']])
    assert.equal(chat.unread(), 0)
  })

  test(`${chat.name}: nothing waits out a login that is not sure, and it goes once it is`, async () => {
    await shown(chat)
    await burst(3, 50, chat)
    whoFails = true
    store.set(viewerUnsureAtom, true)
    await pass(10_000)
    assert.deepEqual(ids(chat.name), [101])
    store.set(viewerUnsureAtom, false)
    await pass(2500)
    assert.deepEqual(ids(chat.name), [101, 103])
  })

  test(`${chat.name}: logging out reads what is left first, and waits a second for it at most`, async () => {
    await shown(chat)
    await burst(3, 50, chat)
    let come = nothing as () => void
    putGate = new Promise((done) => (come = done))
    const out = logout()
    await settle()
    assert.deepEqual(order, ['read 101', 'read 103'])
    await pass(1000)
    assert.deepEqual(order, ['read 101', 'read 103', 'logout'])
    come()
    putGate = null
    assert.equal(await out, true)
    assert.ok(puts.every((put) => put.by === 'ann'))
  })

  for (const status of [429, 503])
    test(`${chat.name}: a busy chat with an api that answers ${status} is asked little, and is read once it answers`, async () => {
      await shown(chat)
      fails = { status, body: status === 429 ? { error: 'slow down', retry_after: 10 } : { error: 'down' } }
      await burst(100, 70, chat)
      const during = of(chat.name).length
      assert.ok(during <= (status === 429 ? 1 : 12), `${during} requests while it refuses`)
      fails = null
      await pass(13_000)
      assert.equal(of(chat.name).at(-1)!.id, 200)
      assert.equal(chat.unread(), 0)
      const all = puts.length
      await pass(20_000)
      assert.equal(puts.length, all)
    })

  test(`${chat.name}: a last mark lost with the connection is sent again`, async () => {
    await shown(chat)
    await burst(3, 50, chat)
    fails = 'cut'
    await pass(2000)
    fails = null
    await pass(3000)
    assert.equal(of(chat.name).at(-1)!.id, 103)
    assert.ok(of(chat.name).length >= 3)
    assert.equal(chat.unread(), 0)
  })

  test(`${chat.name}: marks of another open page of the same login put this one's off, never away`, async () => {
    await shown(chat)
    for (let id = 101; id <= 200; id++) {
      await chat.line(id)
      if (id % 20 === 5) await chat.elsewhere(id)
      await pass(70, 70)
    }
    const during = of(chat.name).length
    assert.equal(during, 1, `${during} requests beside the other page`)
    await pass(3000)
    assert.deepEqual(ids(chat.name), [101, 200])
  })
}

test('two busy chats at once are each read with a few requests', async () => {
  await shown(bob, club)
  await burst(100, 70, bob, club)
  await pass(3000)
  for (const { name } of CHATS) assert.ok(of(name).length <= 6 && of(name).at(-1)!.id === 200, `${name}: ${ids(name)}`)
})

test('going to another private chat reads what is left in the first one', async () => {
  await shown(bob)
  await burst(3, 50, bob)
  selectDm('cat')
  await settle()
  assert.deepEqual(ids('bob'), [101, 103])
})

test('a channel renamed with a mark left is read under its new name', async () => {
  await shown(club)
  await burst(3, 50, club)
  await hear({ type: 'group', group: 'club', what: 'channel_renamed', channel: 'general', name: 'lobby' })
  await pass(3000)
  assert.equal(store.get(chatChannelAtom), 'lobby')
  assert.deepEqual([ids('club/general'), ids('club/lobby')], [[101], [103]])
})

test('a mark of a page from before, with no line, still reads the whole channel', async () => {
  await shown(club)
  covers = [element]
  await club.line(101)
  await hear({ type: 'chat_read', name: 'ann', channel: 'club/general' })
  assert.deepEqual(bell(), [])
})

const GENERAL = 'club/general'
const MEMES = 'club/memes'
const memesLine = (id: number) => notice(id, MEMES)
const goTo = async (channel: string) => {
  serverChat('club').showChannel(channel)
  await settle()
}
const unreadRows = () => bell().toSorted((a, b) => a - b)
function gate(): () => void {
  let come = nothing as () => void
  putGate = new Promise((done) => (come = done))
  return () => {
    putGate = null
    come()
  }
}

for (const count of [1, 3])
  test(`the open channel's lost mark is sent again, with ${count} lines read in the channel before it`, async () => {
    await shown(club)
    await memesLine(90)
    await burst(count, 50, club)
    down = [MEMES]
    await goTo('memes')
    down = []
    assert.deepEqual(ids(MEMES), [90])
    await pass(10_000)
    assert.deepEqual(ids(MEMES), [90, 90])
    assert.deepEqual(ids(GENERAL), count === 1 ? [101] : [101, 103])
    assert.deepEqual(bell(), [])
  })

for (const chat of CHATS)
  test(`${chat.name}: lines read while the api was away for a minute are read on the server too, with nothing else happening`, async () => {
    await shown(chat)
    fails = { status: 503 }
    await chat.line(101)
    await pass(60_000, 250)
    const lost = ids(chat.name).length
    assert.ok(lost <= 9, `${lost} marks in a minute`)
    fails = null
    await pass(46_000, 250)
    assert.deepEqual([ids(chat.name).length, ids(chat.name).at(-1), chat.unread()], [lost + 1, 101, 0])
    await pass(60_000, 250)
    assert.equal(ids(chat.name).length, lost + 1)
  })

for (const chat of CHATS)
  for (const next of ['bea', null])
    for (const onItsWay of [false, true])
      test(`${chat.name}: a mark that failed for a minute${onItsWay ? ' and is on its way' : ''} ends when ${next ? 'another account signs in' : 'the account signs out'}`, async () => {
        await shown(chat)
        fails = { status: 503 }
        await chat.line(101)
        await pass(60_000, 250)
        let come = nothing as () => void
        if (onItsWay) putGate = new Promise((done) => (come = done))
        await pass(31_000, 250)
        const sent = puts.length
        await signIn(next)
        come()
        putGate = null
        await pass(40_000, 250)
        fails = null
        await pass(40_000, 250)
        assert.equal(puts.length, sent)
        assert.ok(puts.every((put) => put.by === 'ann'))
        assert.equal(chat.unread(), 0)
      })

for (const chat of CHATS)
  test(`${chat.name}: a mark that failed for a minute waits while the login is not sure, and lands once it is`, async () => {
    await shown(chat)
    fails = { status: 503 }
    await chat.line(101)
    await pass(60_000, 250)
    whoFails = true
    store.set(viewerUnsureAtom, true)
    const sent = puts.length
    fails = null
    await pass(60_000, 250)
    assert.equal(puts.length, sent)
    whoFails = false
    store.set(viewerUnsureAtom, false)
    await pass(31_000, 250)
    assert.deepEqual(puts.slice(sent).map(({ id, by }) => [id, by]), [[101, 'ann']])
  })

test('the open channel is tried from the start whatever the channel before it used up, and the left one is not', async () => {
  await shown(club)
  await memesLine(90)
  down = [GENERAL, MEMES]
  await club.line(101)
  await pass(3000)
  assert.ok(ids(GENERAL).length >= 2)
  await goTo('memes')
  const left = ids(GENERAL).length
  await pass(3000)
  assert.ok(ids(MEMES).length >= 3)
  await pass(87_000, 250)
  assert.ok(ids(MEMES).length <= 10, `${ids(MEMES).length} marks`)
  assert.equal(ids(GENERAL).length, left)
  assert.deepEqual(bell(), [101])
})

test('a mark that fails after its channel was left gives its row back', async () => {
  await shown(club)
  await memesLine(90)
  down = [GENERAL]
  const come = gate()
  await club.line(101)
  await goTo('memes')
  come()
  await pass(10_000)
  assert.deepEqual([ids(GENERAL), ids(MEMES)], [[101], [90]])
  assert.deepEqual(bell(), [101])
})

test('a lost mark that waits for its next try gives its row back when another channel is opened', async () => {
  await shown(club)
  await memesLine(90)
  down = [GENERAL]
  await club.line(101)
  await goTo('memes')
  await pass(10_000)
  assert.deepEqual([ids(GENERAL), ids(MEMES)], [[101], [90]])
  assert.deepEqual(bell(), [101])
})

test('two channels fail together: the open one is sent again, the left one gives its rows back', async () => {
  await shown(club)
  await memesLine(90)
  await burst(3, 50, club)
  down = [GENERAL, MEMES]
  await goTo('memes')
  assert.deepEqual([ids(GENERAL), ids(MEMES)], [[101, 103], [90]])
  assert.deepEqual(unreadRows(), [103])
  down = []
  await pass(10_000)
  assert.deepEqual([ids(GENERAL), ids(MEMES)], [[101, 103], [90, 90]])
  assert.deepEqual(unreadRows(), [103])
  await goTo('general')
  assert.equal(ids(GENERAL).at(-1), 103)
  assert.deepEqual(bell(), [])
})

for (const later of ['lands', 'fails too'])
  test(`a left channel's mark fails with a later one of it sent: when that one ${later}, ${later === 'lands' ? 'the rows are read' : 'the newest row is given back at once'}`, async () => {
    await shown(club)
    down = [GENERAL]
    const first = gate()
    await burst(3, 50, club)
    if (later === 'lands') down = []
    const second = gate()
    await goTo('memes')
    assert.deepEqual(ids(GENERAL), [101, 103])
    first()
    await settle()
    assert.deepEqual(bell(), [])
    second()
    await settle()
    assert.deepEqual(unreadRows(), later === 'lands' ? [] : [103])
    await pass(10_000)
    assert.deepEqual(ids(GENERAL), [101, 103])
    assert.deepEqual(unreadRows(), later === 'lands' ? [] : [103])
    assert.equal(inboxAsks.length, later === 'lands' ? 0 : 1)
  })

test('a later mark that fails gives back only the rows the first one did not read', async () => {
  await shown(club)
  const first = gate()
  await hear({ type: 'notification', ...noticeOf({ id: 100, channel: GENERAL, read: false }), kind: 'mention', read: undefined })
  await burst(3, 50, club)
  down = [GENERAL]
  const second = gate()
  await goTo('memes')
  assert.deepEqual(ids(GENERAL), [100, 103])
  first()
  await settle()
  second()
  await settle()
  assert.deepEqual(unreadRows(), [103])
})

test('a lost mark leaves its row read when a newer line of the channel took its place', async () => {
  await shown(club)
  down = [GENERAL]
  const come = gate()
  await club.line(101)
  await goTo('memes')
  await notice(102, GENERAL)
  come()
  await settle()
  assert.deepEqual(unreadRows(), [102])
})

test('a mark that fails once its channel is open again is sent again', async () => {
  await shown(club)
  await memesLine(90)
  down = [GENERAL]
  const come = gate()
  await club.line(101)
  await goTo('memes')
  await goTo('general')
  come()
  await settle()
  down = []
  await pass(10_000)
  assert.deepEqual([ids(GENERAL), ids(MEMES)], [[101, 101], [90]])
  assert.deepEqual(bell(), [])
})

test('a mark that fails after its channel was renamed is sent again under the new name', async () => {
  await shown(club)
  fails = { status: 503 }
  const come = gate()
  await club.line(101)
  await hear({ type: 'group', group: 'club', what: 'channel_renamed', channel: 'general', name: 'lobby' })
  fails = null
  come()
  await pass(10_000)
  assert.deepEqual([ids(GENERAL), ids('club/lobby')], [[101], [101]])
  assert.deepEqual(bell(), [])
})

test("the open private chat's lost mark is sent again, whatever the one before it does", async () => {
  await shown(bob)
  await hear({ type: 'dm', ...said(90, 'cat') })
  await burst(3, 50, bob)
  down = ['bob', 'cat']
  selectDm('cat')
  await settle()
  assert.ok(ids('cat').length > 0)
  const tries = ids('cat').length
  down = []
  await pass(10_000)
  assert.equal(ids('cat').length, tries + 1)
})

for (const [what, onItsWay] of [['on its way', true], ['waiting for its next try', false]] as const)
  test(`a private chat left with its mark ${what} shows its number again when the mark is lost`, async () => {
    await shown(bob)
    down = ['bob']
    listed = { bob: 1 }
    const come = onItsWay ? gate() : nothing
    await bob.line(101)
    selectDm('cat')
    come()
    await pass(5000)
    assert.deepEqual(ids('bob'), [101])
    assert.equal(bob.unread(), 1)
  })

test('lines read on another device stay read when a channel is left after its own mark was lost', async () => {
  await shown(club)
  down = [GENERAL]
  await club.line(101)
  saveRead(GENERAL, 101)
  await club.elsewhere(101)
  club.close()
  await pass(5000)
  assert.deepEqual(bell(), [])
  assert.deepEqual(inboxAsks, ['ann'])
})

test('a channel left after its marks were lost counts once, however many lines came, and asks for the list once', async () => {
  await shown(club)
  down = [GENERAL]
  await burst(20, 50, club)
  club.close()
  await pass(5000)
  assert.deepEqual(bell(), [120])
  await pass(60_000, 250)
  assert.deepEqual(inboxAsks, ['ann'])
})

test('several channels left with lost marks ask for the list once', async () => {
  await shown(club)
  await memesLine(90)
  down = [GENERAL, MEMES]
  await burst(3, 50, club)
  await goTo('memes')
  club.close()
  await pass(20_000)
  assert.deepEqual(unreadRows(), [90, 103])
  assert.deepEqual(inboxAsks, ['ann'])
})

test('with everything down a left channel asks for the list ever more slowly, and is right once it answers', async () => {
  await shown(club)
  ;[fails, inboxFails] = ['cut', 'cut']
  await burst(20, 50, club)
  club.close()
  await pass(10 * 60_000, 250)
  assert.ok(inboxAsks.length <= 30, `${inboxAsks.length} asks in ten minutes`)
  const early = inboxAsks.length
  await pass(60_000, 250)
  assert.ok(inboxAsks.length - early <= 2, `${inboxAsks.length - early} asks in a minute`)
  ;[fails, inboxFails] = [null, null]
  await pass(60_000, 250)
  assert.deepEqual(bell(), [120])
  const all = inboxAsks.length
  await pass(60_000, 250)
  assert.equal(inboxAsks.length, all)
})

test('a bell opened while its mark is lost counts a chat once, also when a newer line of it came meanwhile', async () => {
  await shown(club)
  club.close()
  await memesLine(90)
  await club.line(101)
  fails = 'cut'
  const come = gate()
  store.set(notificationsOpenAtom, true)
  markNotificationsRead()
  assert.deepEqual(bell(), [])
  closeNotifications()
  await club.line(102)
  come()
  await pass(5000)
  assert.deepEqual(unreadRows(), [90, 102])
  assert.deepEqual([bellMarks, inboxAsks], [1, ['ann']])
})

test('a bell that stays open after its mark was lost sends no second mark and asks for the list once', async () => {
  await shown(club)
  club.close()
  await club.line(101)
  fails = { status: 503 }
  store.set(notificationsOpenAtom, true)
  markNotificationsRead()
  await pass(60_000, 250)
  assert.deepEqual([bell(), bellMarks, inboxAsks], [[101], 1, ['ann']])
  closeNotifications()
})

test('an open channel whose mark is refused for good does not ask for the list again and again', async () => {
  await shown(club)
  fails = { status: 403 }
  await club.line(101)
  await pass(60_000, 250)
  assert.deepEqual([ids(GENERAL), inboxAsks.length], [[101], 0])
})

for (const [what, wait, next] of [
  ['before the list is asked for', 0, 'bea'],
  ['while the list is on its way', 3000, 'bea'],
  ['before the list is asked for', 0, null],
  ['while the list is on its way', 3000, null]
] as const)
  test(`${next ? 'another account' : 'nobody'} signed in ${what} never sees the rows of the last one`, async () => {
    await shown(club)
    down = [GENERAL]
    await burst(3, 50, club)
    let come = nothing as () => void
    inboxGate = new Promise((done) => (come = done))
    club.close()
    await pass(wait)
    assert.equal(inboxAsks.length, wait ? 1 : 0)
    inboxGate = null
    await signIn(next)
    come()
    await pass(10_000)
    assert.deepEqual(store.get(notificationsAtom), [])
    await signIn('ann')
    assert.deepEqual(bell(), [103])
  })

test('a list that fails after a lost mark changes nothing for the next account', async () => {
  await shown(club)
  ;[down, inboxFails] = [[GENERAL], 'cut']
  await burst(3, 50, club)
  club.close()
  await pass(3000)
  assert.ok(inboxAsks.length >= 1)
  inboxFails = null
  await signIn('bea')
  inboxAsks = []
  await pass(60_000, 250)
  assert.deepEqual([store.get(notificationsAtom), inboxAsks], [[], []])
})

for (const chat of CHATS) {
  test(`${chat.name}: a mark that never gets an answer is sent again, and once when that one lands`, async () => {
    await shown(chat)
    gate()
    await chat.line(101)
    await pass(29_000, 250)
    assert.deepEqual(ids(chat.name), [101])
    putGate = null
    await pass(3000)
    assert.deepEqual([ids(chat.name), chat.unread()], [[101, 101], 0])
    assert.ok(puts.every((put) => put.keepalive))
    await pass(120_000, 250)
    win.dispatchEvent(new Event('online'))
    await pass(5000)
    assert.deepEqual(ids(chat.name), [101, 101])
  })

  test(`${chat.name}: a slow answer is waited for, and nothing is sent twice`, async () => {
    await shown(chat)
    for (const id of [101, 102, 103]) {
      const come = gate()
      await chat.line(id)
      await pass(25_000, 250)
      come()
      await pass(1000)
    }
    await pass(60_000, 250)
    assert.deepEqual([ids(chat.name), chat.unread()], [[101, 102, 103], 0])
  })

  test(`${chat.name}: marks with no answer for ten minutes go out about once a minute, and one lands on a return to the page`, async () => {
    await shown(chat)
    gate()
    await chat.line(101)
    await pass(600_000, 250)
    const lost = ids(chat.name).length
    assert.ok(lost >= 9 && lost <= 16, `${lost} marks in ten minutes`)
    while (ids(chat.name).length === lost) await pass(250, 250)
    await pass(30_250, 250)
    putGate = null
    win.dispatchEvent(new Event('online'))
    await pass(2500)
    assert.equal(ids(chat.name).length, lost + 2)
    await pass(90_000, 250)
    assert.deepEqual([ids(chat.name).length, chat.unread()], [lost + 2, 0])
  })

  test(`${chat.name}: a mark with no answer that reaches the server after its next try changes nothing, and an unseen line stays new`, async () => {
    await shown(chat)
    gate()
    await chat.line(101)
    await pass(1000)
    putGate = null
    await chat.line(102)
    await pass(35_000, 250)
    assert.equal(ids(chat.name).at(-1), 102)
    covers = [element]
    await chat.line(103)
    await pass(2500)
    const sent = ids(chat.name).length
    await chat.elsewhere(102)
    await chat.elsewhere(101)
    assert.equal(chat.unread(), 1)
    await pass(1000)
    assert.deepEqual([chat.unread(), ids(chat.name).length], [1, sent])
  })

  test(`${chat.name}: a chat left with a mark that never gets an answer is new again, and nothing more is sent for it`, async () => {
    await shown(chat)
    gate()
    await chat.line(101)
    chat.close()
    listed = { bob: 1 }
    await pass(29_000, 250)
    assert.equal(chat.unread(), 0)
    putGate = null
    await pass(60_000, 250)
    assert.deepEqual([ids(chat.name), chat.unread()], [[101], 1])
  })

  for (const next of ['bea', null])
    test(`${chat.name}: a mark with no answer ends unheard once ${next ? 'another account signs in' : 'the account signs out'}`, async () => {
      await shown(chat)
      gate()
      await chat.line(101)
      await pass(5000)
      await signIn(next)
      putGate = null
      if (next) await chat.show()
      const [sent, asked] = [puts.length, inboxAsks.length]
      const [dms, rows] = [store.get(dmsAtom), store.get(notificationsAtom)]
      await pass(90_000, 250)
      assert.deepEqual(puts.slice(sent), [])
      assert.ok(puts.every((put) => put.by === 'ann' || put.id !== 101))
      assert.deepEqual([inboxAsks.length, store.get(dmsAtom), store.get(notificationsAtom)], [asked, dms, rows])
    })
}

const privateLine = async (id: number, from = 'bob') => {
  const row = { id, channel: from, read: false, from }
  saved = [row, ...saved.filter((n) => n.read || n.channel !== from)]
  await hear({ type: 'notification', ...noticeOf(row), read: undefined })
  await hear({ type: 'dm', ...said(id, from) })
}

for (const [what, onItsWay, leaveBob] of [
  ['closed with its mark on its way', true, hideDms],
  ['closed with its mark waiting for its next try', false, hideDms],
  ['left for another chat with its mark on its way', true, () => selectDm('cat')],
  ['left for another chat with its mark waiting for its next try', false, () => selectDm('cat')]
] as const)
  test(`a private chat ${what} is new in the bell too when the mark is lost, and the bell asks once`, async () => {
    await shown(bob)
    await privateLine(90, 'cat')
    down = ['bob', 'cat']
    listed = { bob: 1, cat: 1 }
    const come = onItsWay ? gate() : nothing
    await privateLine(101)
    leaveBob()
    down = ['bob']
    come()
    await pass(5000)
    assert.equal(bob.unread(), 1)
    assert.ok(bell().includes(101), `the bell has ${JSON.stringify(bell())}`)
    await pass(60_000, 250)
    assert.deepEqual(inboxAsks, ['ann'])
  })

test('a private chat with a mark that never gets an answer is new in the bell once it was left', async () => {
  await shown(bob)
  gate()
  listed = { bob: 1 }
  await privateLine(101)
  hideDms()
  await pass(60_000, 250)
  assert.deepEqual([bob.unread(), bell(), inboxAsks], [1, [101], ['ann']])
})

test('a lost mark of a private chat is right in the bell when another device read a part of it meanwhile', async () => {
  await shown(bob)
  down = ['bob']
  listed = { bob: 1 }
  await privateLine(101)
  await pass(100)
  await privateLine(102)
  await pass(2500)
  hideDms()
  await bob.elsewhere(101)
  await pass(5000)
  assert.deepEqual([bell(), inboxAsks], [[102], ['ann']])
})

test('a lost mark of a private chat leaves the bell read when another device read all of it meanwhile', async () => {
  await shown(bob)
  down = ['bob']
  await privateLine(101)
  saveRead('bob', 101)
  await bob.elsewhere(101)
  hideDms()
  await pass(5000)
  assert.deepEqual(bell(), [])
})

test('marks of private chats that land never ask for the bell list', async () => {
  await shown(bob)
  for (let id = 101; id <= 120; id++) {
    await privateLine(id)
    await pass(700)
  }
  selectDm('cat')
  await settle()
  await privateLine(121, 'cat')
  hideDms()
  await pass(60_000, 250)
  assert.ok(puts.length > 5)
  assert.deepEqual([bell(), inboxAsks], [[], []])
})

test('a private mark lost for a moment and sent again while the chat is open never asks for the bell list', async () => {
  await shown(bob)
  down = ['bob']
  await privateLine(101)
  await pass(3000)
  down = []
  await pass(60_000, 250)
  assert.deepEqual([bob.unread(), bell(), inboxAsks], [0, [], []])
})

test('with everything down a left private chat asks for the bell list ever more slowly, and is right once it answers', async () => {
  await shown(bob)
  ;[fails, inboxFails] = ['cut', 'cut']
  listed = { bob: 1 }
  await privateLine(101)
  await pass(1000)
  hideDms()
  await pass(10 * 60_000, 250)
  assert.ok(inboxAsks.length > 1 && inboxAsks.length <= 30, `${inboxAsks.length} asks in ten minutes`)
  ;[fails, inboxFails] = [null, null]
  await pass(60_000, 250)
  assert.deepEqual(bell(), [101])
  const all = inboxAsks.length
  await pass(60_000, 250)
  assert.equal(inboxAsks.length, all)
})

for (const next of ['bea', null])
  for (const [what, wait] of [['before the bell list is asked for', 500], ['while the bell list is on its way', 3000]] as const)
    for (const listFails of [false, true])
      test(`a private mark was lost: ${next ? 'another account' : 'nobody'} signed in ${what}${listFails ? ', which fails,' : ''} never sees the rows of the last one`, async () => {
        await shown(bob)
        down = ['bob']
        await privateLine(101)
        await pass(1000)
        let come = nothing as () => void
        inboxGate = new Promise((done) => (come = done))
        inboxFails = listFails ? 'cut' : null
        hideDms()
        await pass(wait)
        assert.equal(inboxAsks.length, wait > 2500 ? 1 : 0)
        ;[inboxGate, inboxFails] = [null, null]
        await signIn(next)
        come()
        await pass(40_000, 250)
        assert.deepEqual(store.get(notificationsAtom), [])
        await signIn('ann')
        assert.deepEqual(bell(), [101])
      })

const hungBell = () => {
  let come = nothing as () => void
  inboxGate = new Promise((done) => (come = done))
  return () => {
    inboxGate = null
    come()
  }
}
const bellAsked = () => hear({ type: 'link', phase: 'open' })

test('a private chat left with a lost mark is new in the bell once the first list request, which hangs, has had its 30 quiet seconds', async () => {
  await shown(bob)
  down = ['bob']
  listed = { bob: 1 }
  await privateLine(101)
  hungBell()
  hideDms()
  await pass(5000)
  assert.deepEqual([bell(), inboxAsks], [[], ['ann']])
  inboxGate = null
  await pass(35_000, 250)
  assert.deepEqual([bell(), inboxAsks], [[101], ['ann', 'ann']])
  await pass(60_000, 250)
  assert.equal(inboxAsks.length, 2)
})

for (const had of [true, false])
  test(`a first bell list request that hangs with ${had ? 'a' : 'no'} list there shows what a failed one shows, and is made again`, async () => {
    saved = [{ id: 90, channel: 'cat', from: 'cat', read: false }]
    forgetNotifications()
    if (had) await loadNotifications()
    const before = had ? [90] : undefined
    const rows = () => store.get(notificationsAtom)?.map((n) => n.id)
    inboxAsks = []
    hungBell()
    void loadNotifications()
    await pass(29_000, 250)
    assert.deepEqual([rows(), store.get(notificationsFailedAtom), inboxAsks.length], [before, false, 1])
    saved = saved.map((n) => ({ ...n, read: true }))
    await pass(1000, 250)
    assert.deepEqual([rows(), store.get(notificationsFailedAtom)], [before, true])
    inboxGate = null
    await pass(5000, 250)
    assert.deepEqual([rows(), bell(), store.get(notificationsFailedAtom), inboxAsks.length], [[90], [], false, 2])
  })

test('a link that opens again while the first bell list request hangs has the list asked for after it', async () => {
  await bellAsked()
  inboxAsks = []
  hungBell()
  await bellAsked()
  saved = [{ id: 90, channel: 'cat', from: 'cat', read: false }]
  await bellAsked()
  inboxGate = null
  await pass(31_000, 250)
  assert.deepEqual([bell(), inboxAsks.length], [[90], 2])
})

test('a first bell list request answered after 25 seconds is waited for and not made twice', async () => {
  saved = [{ id: 90, channel: 'cat', from: 'cat', read: false }]
  inboxAsks = []
  const come = hungBell()
  void loadNotifications()
  await pass(25_000, 250)
  come()
  await pass(60_000, 250)
  assert.deepEqual([bell(), store.get(notificationsFailedAtom), inboxAsks.length], [[90], false, 1])
})

for (const next of ['bea', null])
  test(`a first bell list request that hangs shows nothing of the last account once ${next ? 'another signed in' : 'nobody is signed in'}`, async () => {
    saved = [{ id: 90, channel: 'cat', from: 'cat', read: false }]
    hungBell()
    void loadNotifications()
    await pass(10_000, 250)
    inboxGate = null
    inboxAsks = []
    await signIn(next)
    await pass(60_000, 250)
    assert.deepEqual([store.get(notificationsAtom), store.get(notificationsFailedAtom), inboxAsks], [[], false, next ? [next] : []])
  })

for (const [what, comeBack] of [
  ['closed and opened again', () => (hideDms(), openDmWith('bob'))],
  ['left for another chat and opened again', () => (selectDm('cat'), selectDm('bob'))]
] as const)
  for (const ending of ['fails', 'never gets an answer'])
    test(`a private chat ${what} under a cover is new in the list and the bell when its old mark ${ending}, and is read once uncovered`, async () => {
      await shown(bob)
      down = ['bob']
      listed = { bob: 1 }
      const come = gate()
      await privateLine(101)
      covers = [element]
      comeBack()
      await pass(1000)
      assert.deepEqual([ids('bob'), bob.unread(), bell()], [[101], 0, []])
      if (ending === 'fails') come()
      await pass(40_000, 250)
      assert.deepEqual([ids('bob'), bob.unread(), bell(), inboxAsks], [[101], 1, [101], ['ann']])
      ;[putGate, down, covers] = [null, [], []]
      await pass(5000)
      await hear({ type: 'dm', ...said(102) })
      await pass(5000)
      assert.deepEqual([ids('bob').at(-1), bob.unread()], [102, 0])
    })
