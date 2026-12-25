import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })

const nothing = () => undefined
const at = { left: 0, top: 60, right: 390, bottom: 760 }
const element = { parentElement: null, style: { zIndex: 'auto', visibility: 'visible' }, contains: () => false, closest: () => ({}), getBoundingClientRect: () => at }
const lines = () => element as unknown as HTMLElement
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

globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
  const path = decodeURIComponent(input)
  const chat = /^\/api\/(?:dm\/(\w+)|groups\/(\w+)\/channels\/(\w+))\/read$/.exec(path)
  if (chat) {
    const { id } = JSON.parse(String(init.body ?? '{"id":0}')) as { id: number }
    const by = (init.headers as Record<string, string>)['x-page-account']!
    puts.push({ chat: chat[1] ?? `${chat[2]}/${chat[3]}`, id, by, at: Date.now() - began, keepalive: init.keepalive === true })
    order.push(`read ${id}`)
    const fail = fails
    await putGate
    if (fail === 'cut') throw new TypeError('Failed to fetch')
    return fail ? Response.json(fail.body ?? { error: 'no' }, { status: fail.status }) : new Response(null, { status: 204 })
  }
  if (path === '/api/logout') {
    order.push('logout')
    return new Response(null, { status: 204 })
  }
  if (path === '/api/me' && whoFails) throw new TypeError('Failed to fetch')
  const me = store.get(meAtom) ?? null
  const answer = path.startsWith('/api/groups/club?') ? group
    : path === '/api/me' ? { name: me }
    : path === '/api/notifications' ? { settings: {}, items: [] }
    : path.includes('/messages') ? { general: [], memes: [] }
    : path === '/api/explore' ? { yours: [], discover: [] }
    : path === '/api/dms' ? (me ? ['bob', 'cat'].map(person) : [])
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
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')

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
    line: (id) => hear({ type: 'notification', id, kind: 'chat', name: 'bob', actor: 'u-bob', verified: true, avatar: null, at: id, text: 'hi', session: null, channel: 'club/general' }),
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
  ;[fails, putGate, whoFails] = [null, null, false]
  await signIn('ann')
})
afterEach(async () => {
  fails = null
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
