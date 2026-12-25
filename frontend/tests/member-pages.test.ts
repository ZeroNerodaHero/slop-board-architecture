import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

registerHooks({
  load(url, context, next) {
    if (/\/ChatEmbeds\.tsx/.test(url)) return { format: 'module', source: 'export const embedOf = () => null', shortCircuit: true }
    return next(url, context)
  }
})

await import('./alias.ts')

type Role = { id: string; name: string; color: string }
type Row = { name: string; owner: boolean; avatar: number | null; joined: number; roles: Role[]; timeout: number | null }
type Change = { what: string } & Record<string, unknown>
type Ask = { who: string | null; after: string | null; answer: () => Promise<void>; fail: () => Promise<void> }

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 })
const turn = () => new Promise((done) => setImmediate(done))
async function settle(ms = 20) {
  for (let i = 0; i < 4; i++) await turn()
  mock.timers.tick(ms)
  for (let i = 0; i < 8; i++) await turn()
}

const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 300,
  __BUILD__: 'b1',
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})

let topics: string[] = []
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })

const PAGE = 20
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const RED: Role = { id: 'r1', name: 'boss', color: '#ff0000' }
const BLUE: Role = { id: 'r2', name: 'crew', color: '#0000ff' }
const m = (n: number) => `m${String(n).padStart(2, '0')}`
const row = (name: string, more: Partial<Row> = {}): Row => ({ name, owner: false, avatar: null, joined: 100, roles: [], timeout: null, ...more })

let server = ''
let rooms = 0
let account: string | null = 'ann'
let everyone: Row[] = []
let roles: Role[] = []
let order = 'name'
let holds = false
let holdsRoom = false
let pages: Ask[] = []
let roomAsks: Ask[] = []

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const byPlace = (a: Row, b: Row) =>
  Number(b.owner) - Number(a.owner) || (order === 'newest' ? b.joined - a.joined : order === 'oldest' ? a.joined - b.joined : 0) || (a.name < b.name ? -1 : Number(a.name > b.name))
const inOrder = () => [...everyone].sort(byPlace)
const served = (list: Row[]) => list.map((r) => ({ ...r, joined: Math.round(r.joined) }))
const cursorOf = (r: Row) => `${Number(r.owner)}.${Math.round(r.joined * 1e6)}.${r.name}`
function placeOf(cursor: string): Row {
  const [owner, joined, ...name] = cursor.split('.')
  return row(name.join('.'), { owner: owner === '1', joined: Number(joined) / 1e6 })
}
function cut(limit: number, from: string | null) {
  const rest = from ? inOrder().filter((r) => byPlace(r, placeOf(from)) > 0) : inOrder()
  const members = rest.slice(0, limit)
  return { members: served(members), next: limit < rest.length ? cursorOf(members.at(-1)!) : null }
}
function held(list: Ask[], body: string, hold: boolean, after: string | null): Promise<Response> | Response {
  const who = account
  if (!hold) {
    list.push({ who, after, answer: async () => undefined, fail: async () => undefined })
    return new Response(body)
  }
  return new Promise((done) => {
    list.push({
      who,
      after,
      answer: async () => {
        done(new Response(body))
        await settle()
      },
      fail: async () => {
        done(respond({ error: 'down' }, 503))
        await settle()
      }
    })
  })
}

globalThis.fetch = (async (input: string | URL) => {
  const url = new URL(String(input), 'http://local')
  const limit = Number(url.searchParams.get('limit') ?? url.searchParams.get('roster'))
  if (url.pathname === '/api/me') return respond({ name: account })
  if (url.pathname === `/api/groups/${server}/members`) {
    const after = url.searchParams.get('after')
    return held(pages, JSON.stringify(cut(limit, after)), holds, after)
  }
  if (url.pathname === `/api/groups/${server}`) {
    const { members, next } = cut(limit, null)
    const room = {
      name: server, slug: server, badge: 'clb', color: '#f2cc60', about: `for ${account ?? 'a guest'}`, members: everyone.length, mine: account !== null, owner: false, admin: false, public: true,
      member_order: order, icon: null, banner: null, perms: PERMS, roles: roles.map((role) => ({ ...role, perms: PERMS, channels: [], cooldown: 0 })), channels: [], muted: [], pins: {}, voice: {},
      roster: members, roster_next: next, holders: Object.fromEntries(roles.map((role) => [role.id, everyone.filter((r) => r.roles.some((h) => h.id === role.id)).map((r) => r.name)])), shield: null
    }
    return held(roomAsks, JSON.stringify(room), holdsRoom, null)
  }
  if (url.pathname.endsWith('/messages')) return respond({})
  if (url.pathname.includes('/shield/config')) return respond({ enabled: {} })
  return respond([])
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, loadMoreMembers, roomAtom, rosterMoreAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const shown = () => (store.get(roomAtom)?.roster ?? []).map((r) => ({ ...r, timeout: r.timeout ?? null })) as unknown as Row[]
const people = () => shown().map((r) => r.name)
const find = (name: string) => shown().find((r) => r.name === name)
const tell = async (change: Change) => {
  hear({ type: 'group', group: server, ...change })
  await settle()
}
const without = (name: string) => everyone.filter((r) => r.name !== name)
const edit = (name: string, more: Partial<Row>) => everyone.map((r) => (r.name === name ? { ...r, ...more } : r))
function link() {
  port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
  hear({ type: 'subbed', rev: 1, topics, refused: [], evicted: [] })
}
async function arrive() {
  enterRoom(server)
  await settle()
  assert.equal(shown().length, PAGE)
}
async function more() {
  void loadMoreMembers(300)
  await settle()
}
async function secondPage() {
  await arrive()
  holds = true
  await more()
  assert.equal(pages.length, 1)
}
const asServed = (count: number) => served(inOrder().slice(0, count))

store.set(meAtom, 'ann')
startEvents()
link()
await settle()

beforeEach(() => {
  account = 'ann'
  store.set(meAtom, 'ann')
  server = `club${++rooms}`
  order = 'name'
  roles = [RED, BLUE]
  everyone = [row('ann'), ...Array.from({ length: 70 }, (_, i) => row(m(i), { joined: 100 + i }))]
  everyone = edit(m(30), { roles: [BLUE] })
  holds = false
  holdsRoom = false
  pages = []
  roomAsks = []
})
afterEach(async () => {
  leaveRoom()
  await settle()
})
after(() => mock.timers.reset())

const on = m(30)
const gone = () => (everyone = without(on))
const facts: [string, Change, () => void][] = [
  ['kicked', { what: 'left', who: on, by: 'kick', members: 70 }, gone],
  ['banned', { what: 'banned', who: on, reason: 'spam', members: 70 }, gone],
  ['given a role', { what: 'held', who: on, role: RED }, () => (everyone = edit(on, { roles: [BLUE, RED] }))],
  ['relieved of a role', { what: 'unheld', who: on, id: 'r2' }, () => (everyone = edit(on, { roles: [] }))],
  ['timed out', { what: 'timeout', who: on, until: 2000 }, () => (everyone = edit(on, { timeout: 2000 }))],
  ['holding a role that is recoloured', { what: 'role', role: { ...BLUE, color: '#00ff00', perms: PERMS, cooldown: 0 }, channels_changed: false }, () => (everyone = edit(on, { roles: [{ ...BLUE, color: '#00ff00' }] }))],
  ['holding a role that is deleted', { what: 'unrole', id: 'r2', channels_changed: false }, () => (everyone = edit(on, { roles: [] }))]
]
const joins: [string, Change, () => void] = ['new', { what: 'joined', who: 'm30b', avatar: null, joined: 900, members: 72 }, () => (everyone = [...everyone, row('m30b', { joined: 900 })])]

for (const read of ['before', 'after'] as const)
  for (const [how, change, happens] of [...facts, joins])
    test(`someone on the next page is ${how} while it loads, the page read ${read} it: the list is as a fresh one`, async () => {
      await arrive()
      holds = true
      if (read === 'after') happens()
      await more()
      if (read === 'before') happens()
      await tell(change)
      await pages[0]!.answer()
      assert.deepEqual(shown(), asServed(people().length))
      assert.ok(people().length >= 2 * PAGE - 1)
      assert.equal(store.get(rosterMoreAtom), 'idle')
      assert.deepEqual([pages.length, roomAsks.length], [1, 1])
    })

test('an owner of the first page who stops being one while the next page loads moves down to their place', async () => {
  everyone = edit(on, { owner: true })
  await secondPage()
  assert.equal(people()[0], on)
  everyone = edit(on, { owner: false })
  await tell({ what: 'owner', who: on, owner: false })
  await pages[0]!.answer()
  assert.deepEqual(shown(), asServed(people().length))
  assert.ok(people().includes(on))
})

test('kicked, back again and given a role while the page loads, a channel renamed in between: the last word stays', async () => {
  await secondPage()
  await tell({ what: 'left', who: on, by: 'kick', members: 70 })
  await tell({ what: 'left', who: m(31), by: 'kick', members: 69 })
  await tell({ what: 'channel_renamed', channel: 'a', name: 'b' })
  await tell({ what: 'joined', who: on, avatar: 7, joined: 900, members: 70 })
  await tell({ what: 'held', who: on, role: RED })
  await pages[0]!.answer()
  assert.deepEqual(find(on), { name: on, owner: false, avatar: 7, joined: 900, roles: [RED], timeout: null })
  assert.equal(find(m(31)), undefined)
  assert.equal(new Set(people()).size, people().length)
})

test('what is heard before the page is asked for or after it landed is not put on it twice', async () => {
  await arrive()
  await tell({ what: 'left', who: on, by: 'kick', members: 70 })
  holds = true
  await more()
  await pages[0]!.answer()
  assert.ok(find(on))
  await tell({ what: 'left', who: on, by: 'kick', members: 70 })
  assert.equal(find(on), undefined)
  await more()
  await pages[1]!.answer()
  assert.equal(find(on), undefined)
  assert.equal(shown().length, 3 * PAGE - 1)
})

test('a page that fails and is asked for again carries only what was heard since', async () => {
  await secondPage()
  everyone = without(on)
  await tell({ what: 'left', who: on, by: 'kick', members: 70 })
  await pages[0]!.fail()
  assert.equal(store.get(rosterMoreAtom), 'failed')
  everyone = [...everyone, row(on, { joined: 900, roles: [RED] })]
  await more()
  await pages[1]!.answer()
  assert.deepEqual(find(on)?.roles, [RED])
  assert.equal(store.get(rosterMoreAtom), 'idle')
  assert.equal(pages.length, 2)
})

const reorder = async () => {
  await arrive()
  holds = true
  order = 'newest'
  await tell({ what: 'order', order: 'newest' })
  assert.equal(pages.length, 1)
  assert.equal(pages[0]!.after, null)
}
const top = m(65)

for (const [how, change, happens] of [
  ['kicked', { what: 'left', who: top, by: 'kick', members: 70 }, () => (everyone = without(top))],
  ['given a role', { what: 'held', who: top, role: RED }, () => (everyone = edit(top, { roles: [RED] }))],
  ['timed out', { what: 'timeout', who: top, until: 2000 }, () => (everyone = edit(top, { timeout: 2000 }))]
] as [string, Change, () => void][])
  test(`someone is ${how} while the list loads in its new order: the list is as a fresh one`, async () => {
    await reorder()
    happens()
    await tell(change)
    await pages[0]!.answer()
    assert.deepEqual(shown(), asServed(people().length))
    assert.ok(people().length >= PAGE - 1)
    assert.deepEqual([pages.length, roomAsks.length], [1, 1])
  })

test('someone new joins while the list loads in its new order: they are on top of it', async () => {
  await reorder()
  everyone = [...everyone, row('zoe', { joined: 900 })]
  await tell({ what: 'joined', who: 'zoe', avatar: null, joined: 900, members: 72 })
  await pages[0]!.answer()
  assert.equal(people()[0], 'zoe')
  assert.equal(pages.length, 1)
})

test('someone shown becomes an owner while the list loads in its new order, and is not on its first page: asked once more', async () => {
  await reorder()
  assert.ok(people().includes(m(3)))
  everyone = edit(m(3), { owner: true })
  await tell({ what: 'owner', who: m(3), owner: true })
  assert.equal(pages.length, 1)
  await pages[0]!.answer()
  assert.equal(pages.length, 2)
  await pages[1]!.answer()
  assert.deepEqual(shown(), asServed(PAGE))
  assert.equal(pages.length, 2)
})

for (const first of ['the new order', 'the next page'] as const)
  test(`the next page is asked for while the list loads in its new order, ${first} lands first: nobody is skipped`, async () => {
    await reorder()
    await more()
    assert.equal(pages.length, 2)
    const [list, next] = [pages[0]!, pages[1]!]
    for (const ask of first === 'the new order' ? [list, next] : [next, list]) await ask.answer()
    assert.equal(store.get(rosterMoreAtom), 'idle')
    assert.deepEqual(shown(), asServed(PAGE))
    await more()
    await pages[2]!.answer()
    assert.deepEqual(shown(), asServed(2 * PAGE))
  })

const accounts = [['ann', null], [null, 'bob'], ['ann', 'bob']] as const
for (const [from, to] of accounts)
  for (const which of ['the next page', 'the new order'] as const)
    for (const how of ['not started', 'answered', 'failed'] as const)
      test(`${from ?? 'a guest'} becomes ${to ?? 'a guest'} while ${which} loads, the new room ${how}: that page never lands`, async () => {
        account = from
        store.set(meAtom, from)
        if (which === 'the next page') await secondPage()
        else await reorder()
        await tell({ what: 'held', who: on, role: RED })
        const seen: string[][] = []
        account = to
        store.set(meAtom, to)
        const off = store.sub(roomAtom, () => seen.push(people()))
        if (how !== 'not started') {
          holdsRoom = true
          leaveRoom()
          enterRoom(server)
          await settle()
          assert.deepEqual(roomAsks.map((ask) => ask.who), [from, to])
          if (how === 'answered') await roomAsks[1]!.answer()
          else await roomAsks[1]!.fail()
        }
        const before = people()
        const count = seen.length
        await pages[0]!.answer()
        off()
        assert.equal(seen.length, count)
        assert.deepEqual(people(), before)
        if (how === 'answered') assert.equal(store.get(roomAtom)?.about, `for ${to ?? 'a guest'}`)
        if (how === 'failed') assert.equal(store.get(roomAtom), null)
      })

test('the link comes back while the next page loads: the room is asked for once and the page is dropped', async () => {
  await secondPage()
  everyone = without(on)
  port.onmessage?.({ data: { kind: 'phase', phase: 'closed' } })
  await settle()
  link()
  await settle()
  assert.deepEqual([pages.length, roomAsks.length], [1, 2])
  await pages[0]!.answer()
  assert.equal(shown().length, PAGE)
  await more()
  await pages[1]!.answer()
  assert.equal(find(on), undefined)
  assert.deepEqual([pages.length, roomAsks.length], [2, 2])
})

const last = m(39)
async function untilTheEnd() {
  holds = false
  while (store.get(roomAtom)?.roster_next) await more()
  assert.deepEqual(shown(), served(inOrder()))
  assert.equal(roomAsks.length, 1)
}
async function leaves(who: string) {
  everyone = without(who)
  await tell({ what: 'left', who, by: 'kick', members: everyone.length })
}
async function comes(who: string, joined: number) {
  everyone = [...everyone, row(who, { joined })]
  await tell({ what: 'joined', who, avatar: null, joined: Math.round(joined), members: everyone.length })
}

for (const by of ['name', 'newest', 'oldest'] as const) {
  const setUp = () => {
    order = by
    everyone = Array.from({ length: 50 }, (_, i) => row(m(i), { joined: by === 'newest' ? 500 - i : 100 + i }))
  }

  for (const read of ['before', 'between', 'after'] as const)
    test(`by ${by}, the last of a page is kicked and let in again while it loads, the page read ${read}: everyone is listed once`, async () => {
      setUp()
      await arrive()
      holds = true
      if (read === 'before') await more()
      everyone = without(last)
      if (read === 'between') await more()
      everyone = [...everyone, row(last, { joined: 900 })]
      if (read === 'after') await more()
      await tell({ what: 'left', who: last, by: 'kick', members: 49 })
      await tell({ what: 'joined', who: last, avatar: null, joined: 900, members: 50 })
      await pages[0]!.answer()
      await untilTheEnd()
      assert.equal(pages.length, 2)
    })

  test(`by ${by}, the last one loaded is kicked and let in again with nothing loading: everyone is listed once`, async () => {
    setUp()
    await arrive()
    await more()
    assert.equal(people().at(-1), last)
    await leaves(last)
    await comes(last, 900)
    await untilTheEnd()
    assert.equal(pages.length, 2)
  })

  test(`by ${by}, someone new comes in where the last ones loaded were: everyone is listed once`, async () => {
    setUp()
    await arrive()
    await more()
    await leaves(last)
    await leaves(m(38))
    await comes('m38b', 900)
    await untilTheEnd()
    assert.equal(pages.length, 2)
  })

  test(`by ${by}, an owner stops being one and belongs where the last one loaded was: everyone is listed once`, async () => {
    setUp()
    everyone = [...everyone, row('m37b', { owner: true, joined: by === 'newest' ? 462.6 : 137.4 })]
    await arrive()
    await more()
    assert.equal(people().at(-1), m(38))
    await leaves(m(38))
    everyone = edit('m37b', { owner: false })
    await tell({ what: 'owner', who: 'm37b', owner: false })
    await untilTheEnd()
    assert.equal(pages.length, 2)
  })
}

test('by newest, someone comes in the same second as the last one loaded: everyone is listed once', async () => {
  order = 'newest'
  everyone = Array.from({ length: 50 }, (_, i) => row(m(i), { joined: 900 }))
  await arrive()
  await comes('zoe', 900.25)
  while (store.get(roomAtom)?.roster_next) await more()
  assert.deepEqual(people().sort(), everyone.map((r) => r.name).sort())
})

test('by name, someone the server sorts before the last one loaded and the browser after them: everyone is listed once', async () => {
  everyone = [...Array.from({ length: 39 }, (_, i) => row(m(i))), row('m39_'), ...Array.from({ length: 10 }, (_, i) => row(m(40 + i)))]
  await arrive()
  await more()
  assert.equal(people().at(-1), 'm39_')
  await comes('m391', 900)
  holds = false
  await more()
  assert.deepEqual(people().sort(), everyone.map((r) => r.name).sort())
  assert.equal(store.get(roomAtom)?.roster_next, null)
})
