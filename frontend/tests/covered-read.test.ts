import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')
mock.timers.enable({ apis: ['setTimeout', 'Date'] })

const nothing = () => undefined
const SEEN = { left: 0, top: 60, right: 390, bottom: 760 }
const GONE = { left: 0, top: 900, right: 390, bottom: 1600 }
let place = SEEN
const element = { parentElement: null, style: { zIndex: 'auto', visibility: 'visible' }, contains: () => false, closest: () => ({}), querySelectorAll: (): unknown[] => [], getBoundingClientRect: () => place }
let drawn = true
let drawnIn = 'general'
const lines = () => ({ ...element, dataset: { channel: drawnIn }, querySelector: () => null, querySelectorAll: () => (drawn ? [element] : []) }) as unknown as HTMLElement
let covers: (typeof element)[] = []
const page = Object.assign(new EventTarget(), { visibilityState: 'visible', fullscreenElement: null, querySelectorAll: () => covers })
const localStorage = { getItem: () => null, setItem: nothing, removeItem: nothing }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerWidth: 390, innerHeight: 844, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, {
  addEventListener: nothing,
  removeEventListener: nothing,
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  getComputedStyle: (el: typeof element) => el.style
})
const port = { onmessage: null as ((e: { data: object }) => void) | null, start: nothing, close: nothing, postMessage: nothing }
Object.assign(globalThis, { SharedWorker: class { port = port } })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const group = {
  name: 'club', badge: 'club', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [], channels: [{ name: 'general', about: '', home: true }], roster: [], roster_next: null, holders: {}, muted: []
}
const row = (id: number, kind = 'mention', channel: string | null = 'club/general') => ({ id, kind, name: 'bob', actor: 'u-bob', verified: true, avatar: null, at: id, read: false, text: 'hi', session: null, channel })
const said = (id: number) => ({ id, from: 'bob', to: 'ann', text: `line ${id}`, at: id, images: [], reply: null })

let puts: string[] = []
let items: Record<string, ReturnType<typeof row>[]> = {}
let thread: ReturnType<typeof said>[] = []
let unreadThere = 0
let down = false
let lost = false
let held: Promise<void> | null = null

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const me = store.get(meAtom) ?? ''
  if (init?.method === 'PUT') {
    puts.push(path + (typeof init.body === 'string' && path.startsWith('/api/dm/') ? ` ${(JSON.parse(init.body) as { id: number }).id}` : ''))
    if (lost) throw new TypeError('Failed to fetch')
    return new Response(null, { status: 204 })
  }
  const answer = path.startsWith('/api/groups/club?') ? group
    : path === '/api/notifications' ? { settings: {}, items: items[me] ?? [] }
    : path.includes('/messages') ? { general: [] }
    : path === '/api/explore' ? { yours: [], discover: [] }
    : path === '/api/dms' ? (me === 'ann' ? [{ id: 'u-bob', name: 'bob', avatar: null, verified: true, bio: '', presence: 'online', unread: unreadThere, last: thread.at(-1) }] : [])
    : path.startsWith('/api/dm/bob') ? { name: 'bob', friends: true, lines: thread }
    : path === '/api/groups' ? []
    : {}
  await held
  if (down) throw new TypeError('Failed to fetch')
  return Response.json(answer)
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { enterRoom, leaveRoom } = await import('../src/infra/atoms/room-atoms.ts')
const { chatShown, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { closeAllDms, dmResultsAtom, dmsAtom, dmsShown, hideDms, loadDms, openDmWith, pickDm, selectDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')

const READ = '/api/groups/club/channels/general/read'
const cover = () => void (covers = [element])
const uncover = () => void (covers = [])
const bell = () => (store.get(notificationsAtom) ?? []).filter((n) => !n.read).map((n) => n.id)
const count = () => store.get(dmsAtom).find((d) => d.name === 'bob')?.unread
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}
const pass = async (ms: number) => {
  for (let gone = 0; gone < ms; gone += 50) {
    mock.timers.tick(50)
    await settle()
  }
}
const tell = async (frame: object) => {
  port.onmessage?.({ data: { kind: 'frame', frame } })
  await settle()
}
const relink = async () => {
  for (const phase of ['closed', 'open']) port.onmessage?.({ data: { kind: 'phase', phase } })
  await settle()
}
const mention = (id: number, kind = 'mention') => tell({ type: 'notification', ...row(id, kind) })
const write = async (id: number) => {
  thread = [...thread, said(id)]
  await tell({ type: 'dm', ...said(id) })
}
async function signIn(name: string | null) {
  store.set(meAtom, name)
  forgetNotifications()
  closeAllDms()
  await loadNotifications()
  await loadDms()
}
let leave: (() => void)[] = []
async function showGroup() {
  enterRoom('club')
  await settle()
  serverChat('club').showChannel('general')
  leave.push(chatShown('club', lines))
}
async function showDm() {
  leave.push(dmsShown(lines))
  openDmWith('bob')
  await settle()
}

startEvents()
after(() => {
  mock.timers.reset()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

beforeEach(async () => {
  uncover()
  place = SEEN
  drawn = true
  drawnIn = 'general'
  store.set(dmResultsAtom, null)
  page.visibilityState = 'visible'
  ;[items, thread, unreadThere, down, lost, held] = [{}, [said(1)], 0, false, false, null]
  await signIn('ann')
  puts = []
})
afterEach(async () => {
  down = false
  for (const away of leave.splice(0)) away()
  leaveRoom()
  await signIn(null)
  await pass(1000)
})

for (const kind of ['mention', 'chat'])
  test(`a ${kind} under a cover stays in the bell, and is read once when the cover goes`, async () => {
    await showGroup()
    cover()
    await mention(10, kind)
    await pass(5000)
    assert.deepEqual([bell(), puts], [[10], []])
    uncover()
    await pass(200)
    assert.deepEqual([bell(), puts], [[], [READ]])
    await pass(5000)
    assert.deepEqual(puts, [READ])
  })

test('several lines under a cover are read with one call', async () => {
  await showGroup()
  cover()
  for (const id of [10, 11, 12]) await mention(id)
  uncover()
  await pass(1000)
  assert.deepEqual([bell(), puts], [[], [READ]])
})

test('a group opened under a cover is read once when the cover goes', async () => {
  items = { ann: [row(3)] }
  await loadNotifications()
  cover()
  await showGroup()
  await pass(1000)
  assert.deepEqual([bell(), puts], [[3], []])
  uncover()
  await pass(1000)
  assert.deepEqual([bell(), puts], [[], [READ]])
})

for (const [what, hide, show] of [
  ['no line of it is drawn', () => (drawn = false), () => (drawn = true)],
  ['the channel before it is still drawn', () => (drawnIn = 'memes'), () => (drawnIn = 'general')]
] as const)
  test(`a group opened while ${what} is read once when its own line is drawn`, async () => {
    items = { ann: [row(3)] }
    await loadNotifications()
    hide()
    await showGroup()
    await pass(1000)
    await mention(4, 'chat')
    assert.deepEqual([bell().sort(), puts], [[3, 4], []])
    show()
    await pass(1000)
    assert.deepEqual([bell(), puts], [[], [READ]])
  })

test('a group left before a line of it is drawn stays unread', async () => {
  items = { ann: [row(3)] }
  await loadNotifications()
  drawn = false
  await showGroup()
  await pass(1000)
  for (const away of leave.splice(0)) away()
  drawn = true
  await pass(1000)
  assert.deepEqual([bell(), puts], [[3], []])
})

test('a group left under the cover stays unread', async () => {
  await showGroup()
  cover()
  await mention(10)
  leave.pop()?.()
  uncover()
  await pass(1000)
  assert.deepEqual([bell(), puts], [[10], []])
})

test('a cover that goes on a hidden page reads nothing until the page is seen', async () => {
  await showGroup()
  cover()
  await mention(10)
  page.visibilityState = 'hidden'
  uncover()
  await pass(1000)
  assert.deepEqual([bell(), puts], [[10], []])
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  await pass(1000)
  assert.deepEqual([bell(), puts], [[], [READ]])
})

test('a login that goes under the cover reads nothing, the next one only its own', async () => {
  items = { bea: [row(20)] }
  await showGroup()
  cover()
  await mention(10)
  await signIn(null)
  uncover()
  await pass(1000)
  assert.deepEqual(puts, [])
  cover()
  await signIn('bea')
  await pass(1000)
  assert.deepEqual([bell(), puts], [[20], []])
  uncover()
  await pass(1000)
  assert.deepEqual([bell(), puts], [[], [READ]])
})

for (const fails of [false, true])
  test(`a list on its way when the account changes under the cover ${fails ? 'and fails ' : ''}shows nothing to the next one`, async () => {
    items = { ann: [row(3)] }
    await showGroup()
    cover()
    let come = nothing as () => void
    held = new Promise((done) => (come = done))
    forgetNotifications()
    void loadNotifications()
    await settle()
    store.set(meAtom, 'bea')
    forgetNotifications()
    down = fails
    come()
    held = null
    await settle()
    uncover()
    await pass(1000)
    assert.deepEqual([bell(), puts], [[], []])
  })

for (const [what, go, back] of [
  ['its lines slide away', () => void (place = GONE), () => void (place = SEEN)],
  ['its chat is left and picked again', pickDm, () => selectDm('bob')],
  ['its chat is closed and opened again', hideDms, () => openDmWith('bob')]
] as const)
  test(`a private message behind open search results stays unread when ${what}, until they close`, async () => {
    await relink()
    await showDm()
    await pass(4000)
    puts = []
    store.set(dmResultsAtom, { name: 'bob', query: 'line', lines: [] })
    await write(2)
    go()
    await write(3)
    await pass(1000)
    back()
    await pass(1000)
    assert.deepEqual([count(), puts], [2, []])
    store.set(dmResultsAtom, null)
    await pass(1000)
    assert.deepEqual([count(), puts], [0, ['/api/dm/bob/read 3']])
  })

test('a private message in a page asked for before the link was lost stays unread behind open search results until they close', async () => {
  await relink()
  await showDm()
  await pass(4000)
  puts = []
  store.set(dmResultsAtom, { name: 'bob', query: 'line', lines: [] })
  ;[thread, unreadThere] = [[said(1), said(2)], 1]
  let come = nothing as () => void
  held = new Promise((done) => (come = done))
  await relink()
  await relink()
  come()
  held = null
  await pass(4000)
  assert.deepEqual([count(), puts], [1, []])
  store.set(dmResultsAtom, null)
  await pass(4000)
  assert.deepEqual([count(), puts], [0, ['/api/dm/bob/read 2']])
})

test('search results of another chat hide nothing of this one', async () => {
  await relink()
  await showDm()
  await pass(4000)
  puts = []
  store.set(dmResultsAtom, { name: 'cat', query: 'line', lines: [] })
  await write(2)
  assert.deepEqual([count(), puts], [0, ['/api/dm/bob/read 2']])
})

test('a private message under a cover stays unread, and is read once when the cover goes', async () => {
  await relink()
  await showDm()
  await pass(4000)
  puts = []
  cover()
  await write(2)
  await write(3)
  await pass(5000)
  assert.deepEqual([count(), puts], [2, []])
  uncover()
  await pass(200)
  assert.deepEqual([count(), puts], [0, ['/api/dm/bob/read 3']])
  await pass(5000)
  assert.equal(puts.length, 1)
})

test('a private chat opened under a cover is read once when the cover goes, also after the page is hidden and seen', async () => {
  unreadThere = 1
  await loadDms()
  cover()
  await showDm()
  page.visibilityState = 'hidden'
  await pass(1000)
  page.visibilityState = 'visible'
  await loadDms()
  await pass(1000)
  assert.deepEqual([count(), puts], [1, []])
  uncover()
  await pass(1000)
  assert.deepEqual([count(), puts], [0, ['/api/dm/bob/read 1']])
})

test('a private chat closed under the cover stays unread', async () => {
  await relink()
  await showDm()
  await pass(2000)
  puts = []
  cover()
  await write(2)
  hideDms()
  uncover()
  await pass(1000)
  assert.deepEqual([count(), puts], [1, []])
})

test('a lost mark is sent again under a cover, for the lines that were seen only', async () => {
  unreadThere = 1
  await loadDms()
  lost = true
  await showDm()
  assert.equal(puts.length, 1)
  cover()
  await write(2)
  lost = false
  await pass(5000)
  assert.deepEqual([count(), puts], [1, ['/api/dm/bob/read 1', '/api/dm/bob/read 1']])
  uncover()
  await pass(1000)
  assert.deepEqual([count(), puts.at(-1)], [0, '/api/dm/bob/read 2'])
})
