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

type Frame = Record<string, unknown>
type Ask = { who: string | null; seen: string | null; answer: () => Promise<void>; fail: (status: number) => Promise<void> }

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
  innerHeight: 800,
  __BUILD__: 'b1',
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})

let topics: string[] = []
let fills: Record<string, string>[] = []
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[]; since?: Record<string, string> }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind === 'fill') fills.push(msg.since ?? {})
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const post = (data: object) => port.onmessage?.({ data })
const hear = (frame: object) => post({ kind: 'frame', frame })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const CREW = { id: 'r1', name: 'crew', color: '#e06c75', perms: PERMS, channels: [] as string[], cooldown: 0 }
const row = (name: string, roles: object[] = []) => ({ name, owner: false, avatar: null, joined: 1, roles })
const channel = (name: string) => ({ name, about: '', home: name === 'general', can_delete: false, can_edit: false, made_by: null, cooldown: 0, kind: 'text', user_limit: 0, uid: `u-${name}` })
const fullRoom = (server: string) => ({
  name: server, slug: server, badge: 'clb', color: '#f2cc60', text_color: null, about: 'old words', members: 3, mine: true, favorite: false, owner: false, owner_role: 'owner', admin: false, public: true,
  adult: false, adult_locked: false, title: 'old title', tab_title: null, renamed_at: null, badge_changed_at: null, member_order: 'name', icon: null, banner: null, perms: PERMS, roles: [CREW],
  channels: [channel('general'), channel('side')], muted: [], pins: {} as Record<string, string[]>, voice: {}, roster: [row('ann'), row('bob', [CREW]), row('cy')] as ReturnType<typeof row>[] | null,
  roster_next: null, holders: { r1: ['bob'] } as Record<string, string[]> | null, shield: null
})
type Room = ReturnType<typeof fullRoom>

let server = ''
let rooms = 0
let facts = 0
let account: string | null = 'ann'
let truth: Room
let asks: Ask[] = []
let holds = false
let tells = true

const outside = (): Room => ({ ...truth, mine: false, ...(truth.public ? {} : { roster: null, holders: null, pins: {} }) })
const seenBy = (who: string | null): Room => (who !== null && truth.roster?.some((m) => m.name === who) ? truth : outside())
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

globalThis.fetch = (async (input: string | URL) => {
  const url = new URL(String(input), 'http://local')
  const path = url.pathname
  if (path === '/api/me') return respond({ name: account })
  if (path === `/api/groups/${server}`) {
    const who = account
    const room = { ...seenBy(who), ...(tells ? { told: { id: `${facts}-0`, to: who } } : {}) }
    return new Promise<Response>((done) => {
      const says = async (body: unknown, status = 200) => {
        done(respond(body, status))
        await settle()
      }
      asks.push({ who, seen: url.searchParams.get('seen'), answer: () => says(room), fail: (status) => says({ error: 'down' }, status) })
      if (!holds) done(respond(room))
    })
  }
  if (path.endsWith('/messages')) return respond({ general: [], side: [] })
  if (path.includes('/shield/config')) return respond({ enabled: {} })
  return respond([])
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const shown = () => store.get(roomAtom) as unknown as Room | null
const opens = async () => {
  post({ kind: 'phase', phase: 'open' })
  hear({ type: 'subbed', rev: 1, topics, refused: [], evicted: [] })
  await settle()
}
const drops = async () => {
  post({ kind: 'phase', phase: 'closed' })
  await settle()
}
const says = async (all: boolean, more: Frame = {}) => {
  const [topic, id] = Object.entries(fills.at(-1) ?? {})[0] ?? []
  hear({ type: 'told', topic, id, to: account, all, ...more })
  await settle()
}
const visit = async () => {
  enterRoom(server)
  serverChat(server).showChannel('general')
  await settle()
}
const become = async (who: string | null) => {
  account = who
  store.set(meAtom, who)
  leaveRoom()
  await visit()
}

store.set(meAtom, 'ann')
startEvents()
await settle()

beforeEach(async () => {
  await drops()
  account = 'ann'
  store.set(meAtom, 'ann')
  server = `once${++rooms}`
  truth = fullRoom(server)
  facts += 1
  asks = []
  fills = []
  holds = false
  tells = true
})
afterEach(async () => {
  leaveRoom()
  await settle()
})
after(() => mock.timers.reset())

test('one visit, one request: the answer came before the link and nothing was missed', async () => {
  await visit()
  assert.equal(shown()?.title, 'old title')
  await opens()
  assert.deepEqual(fills, [{ [`group:${server}`]: `${facts}-0` }])
  await says(true)
  await settle(60_000)
  assert.equal(asks.length, 1)
})

test('one visit, one request: the link opened while the answer was on its way', async () => {
  holds = true
  await visit()
  await opens()
  assert.deepEqual(fills, [])
  await asks[0]!.answer()
  assert.equal(shown()?.title, 'old title')
  await says(true)
  await settle(60_000)
  assert.equal(asks.length, 1)
})

test('a visit on an open link asks once, and a drop after it loads again', async () => {
  await opens()
  await visit()
  assert.deepEqual([asks.length, fills.length], [1, 0])
  truth = { ...truth, title: 'new title' }
  await drops()
  await opens()
  assert.deepEqual([asks.length, fills.length], [2, 0])
  assert.equal(shown()?.title, 'new title')
})

const gaps: [string, () => Partial<Room>][] = [
  ['a rename', () => ({ title: 'new title' })],
  ['a new channel', () => ({ channels: [...truth.channels, channel('fresh')] })],
  ['a role change', () => ({ roles: [{ ...CREW, name: 'team', color: '#61afef' }] })],
  ['a kick of someone else', () => ({ members: 2, roster: [row('ann'), row('cy')], holders: {} })],
  ['your own kick', () => ({ members: 2, roster: [row('bob', [CREW]), row('cy')] })],
  ['your own kick from a private group', () => ({ public: false, members: 2, roster: [row('bob', [CREW]), row('cy')] })],
  ['the group turned private', () => ({ public: false })]
]
for (const [what, change] of gaps)
  for (const when of ['after the answer', 'while the answer is on its way'] as const)
    test(`${what} between the answer and the moment the page is heard shows, the link opens ${when}`, async () => {
      holds = when !== 'after the answer'
      await visit()
      truth = { ...truth, ...change() }
      const id = `${facts}-0`
      facts += 1
      await opens()
      if (holds) await asks[0]!.answer()
      holds = false
      await says(false)
      assert.deepEqual(asks.map((ask) => ask.seen), [null, id], 'the second goes to an address no cache holds')
      const { title, channels, roles, roster, members, public: open, mine } = shown()!
      const want = seenBy('ann')
      assert.deepEqual({ title, channels, roles, roster, members, open, mine }, { title: want.title, channels: want.channels, roles: want.roles, roster: want.roster, members: want.members, open: want.public, mine: want.mine })
      await settle(60_000)
      assert.equal(asks.length, 2)
    })

test('no word from the link: the group loads again after two seconds', async () => {
  await visit()
  truth = { ...truth, title: 'new title' }
  await opens()
  await settle(1_900)
  assert.equal(asks.length, 1)
  await settle(200)
  assert.equal(asks.length, 2)
  assert.equal(shown()?.title, 'new title')
  await says(true)
  assert.equal(asks.length, 2)
})

test('an answer that does not say how new it is loads again at once', async () => {
  tells = false
  await visit()
  truth = { ...truth, title: 'new title' }
  await opens()
  assert.deepEqual([asks.length, fills.length, shown()?.title], [2, 0, 'new title'])
})

test('a word about another answer is not taken', async () => {
  await visit()
  await opens()
  await says(true, { id: '0-1' })
  await says(true, { topic: 'group:other' })
  assert.equal(asks.length, 1)
  await settle(2_000)
  assert.equal(asks.length, 2)
})

test('a drop after the first word loads again', async () => {
  await visit()
  await opens()
  await says(true)
  truth = { ...truth, title: 'new title' }
  await drops()
  await opens()
  assert.deepEqual([asks.length, fills.length, shown()?.title], [2, 1, 'new title'])
})

test('a drop before the word: the next opening loads again and the late word is nothing', async () => {
  await visit()
  await opens()
  await drops()
  truth = { ...truth, title: 'new title' }
  await opens()
  assert.deepEqual([asks.length, shown()?.title], [2, 'new title'])
  await says(true)
  await settle(60_000)
  assert.equal(asks.length, 2)
})

test('a short cut that is mended loads again', async () => {
  await visit()
  await opens()
  await says(true)
  truth = { ...truth, title: 'new title' }
  post({ kind: 'cut' })
  post({ kind: 'resumed' })
  await settle()
  assert.deepEqual([asks.length, shown()?.title], [2, 'new title'])
})

test('the link opened twice while the answer was on its way: it loads again', async () => {
  holds = true
  await visit()
  await opens()
  await drops()
  await opens()
  truth = { ...truth, title: 'new title' }
  await asks[0]!.answer()
  assert.deepEqual([asks.length, fills.length], [2, 0])
  await asks[1]!.answer()
  assert.equal(shown()?.title, 'new title')
})

test('the link is someone else, or nobody: the group loads again', async () => {
  for (const to of ['bob', null]) {
    asks = []
    await drops()
    leaveRoom()
    await visit()
    await opens()
    await says(true, { to })
    assert.equal(asks.length, 2, `${to}`)
  }
})

test('the answer was for another account than the page and the link: the group loads again', async () => {
  account = 'bob'
  await visit()
  account = 'ann'
  await opens()
  await says(true)
  assert.deepEqual(asks.map((ask) => ask.who), ['bob', 'ann'])
  assert.equal(shown()?.mine, true)
})

for (const [how, who] of [['signs out', null], ['switches account', 'eve']] as const) {
  test(`someone ${how} while the link looks: its word is nothing, the new answer is their own`, async () => {
    truth = { ...truth, public: false }
    await visit()
    await opens()
    await become(who)
    assert.deepEqual(asks.map((ask) => ask.who), ['ann', who])
    assert.deepEqual([shown()?.mine, shown()?.roster], [false, null])
    await says(true, { to: 'ann' })
    await says(false, { to: 'ann' })
    await settle(60_000)
    assert.equal(asks.length, 2)
    assert.equal(shown()?.roster, null)
  })

  test(`someone ${how} with the first answer on its way, and the refresh fails: the old answer never shows`, async () => {
    truth = { ...truth, public: false }
    holds = true
    await visit()
    await become(who)
    await opens()
    await asks[0]!.answer()
    assert.equal(shown(), null)
    await asks[1]!.fail(503)
    assert.equal(shown(), null)
    assert.deepEqual(fills, [])
    holds = false
    await settle(60_000)
    assert.ok(asks.slice(1).every((ask) => ask.who === who))
    assert.equal(shown()?.roster ?? null, null)
  })
}

test('signed out and in again before the link opens: one more answer, their own, checked once', async () => {
  await visit()
  await become(null)
  await become('ann')
  assert.deepEqual(asks.map((ask) => ask.who), ['ann', null, 'ann'])
  await opens()
  await says(true)
  await settle(60_000)
  assert.deepEqual([asks.length, fills.length, shown()?.mine], [3, 1, true])
})

test('the second load fails: what was there stays and it is tried again', async () => {
  await visit()
  truth = { ...truth, title: 'new title' }
  holds = true
  await opens()
  await says(false)
  await asks[1]!.fail(503)
  assert.equal(shown()?.title, 'old title')
  holds = false
  await settle(60_000)
  assert.equal(shown()?.title, 'new title')
})

test('another group entered while the link looks: the word about the first one is nothing', async () => {
  await visit()
  await opens()
  const first = fills.at(-1)!
  leaveRoom()
  server = `once${++rooms}`
  truth = { ...fullRoom(server), title: 'second' }
  await visit()
  const [topic, id] = Object.entries(first)[0]!
  hear({ type: 'told', topic, id, to: 'ann', all: false })
  await settle(60_000)
  assert.deepEqual([asks.length, shown()?.title], [2, 'second'])
})
