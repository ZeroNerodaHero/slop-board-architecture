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
type Row = { name: string; owner: boolean; avatar: number | null; joined: number; roles: { id: string; name: string; color: string }[]; timeout?: number | null; possible_alt?: boolean }
type Ask = { who: string | null; answer: () => Promise<void>; fail: (status: number) => Promise<void> }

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
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})

let topics: string[] = []
let fresh: string[] = []
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind === 'fresh') fresh.push(...(msg.topics ?? []))
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const CREW = { id: 'r1', name: 'crew', color: '#e06c75', perms: PERMS, channels: [] as string[], cooldown: 0 }
const held = ({ id, name, color }: typeof CREW) => ({ id, name, color })
const row = (name: string, more: Partial<Row> = {}): Row => ({ name, owner: false, avatar: null, joined: 1, roles: [], ...more })
const channel = (name: string, more: Frame = {}) => ({ name, about: '', home: name === 'general', can_delete: false, can_edit: false, made_by: null, cooldown: 0, kind: 'text', user_limit: 0, uid: `u-${name}`, ...more })
const lineOf = (n: number, text: string) => ({ id: `${n}-0`, from: 'bob', text, at: n, verified: true, groups: [], avatar: null, images: [] })
const fullRoom = (server: string) => ({
  name: server, slug: server, badge: 'clb', color: '#f2cc60', text_color: null as string | null, about: 'old words', members: 3, mine: true, favorite: false, owner: false,
  owner_role: 'owner', admin: false, public: true, adult: false, adult_locked: false, title: 'old title' as string | null, tab_title: null as string | null, renamed_at: null as number | null,
  badge_changed_at: null as number | null, member_order: 'name', icon: null as number | null, banner: null as number | null, perms: PERMS,
  roles: [CREW], channels: [channel('general'), channel('side'), channel('talk', { kind: 'voice' })], muted: [] as string[], pins: { general: ['1-0'] } as Record<string, string[]>,
  voice: {} as Record<string, object[]>, roster: [row('ann'), row('bob', { roles: [held(CREW)] }), row('cy')] as Row[] | null, roster_next: null as string | null,
  holders: { r1: ['bob'] } as Record<string, string[]> | null, shield: null as object | null
})
type Room = ReturnType<typeof fullRoom>

let server = ''
let rooms = 0
let account: string | null = 'ann'
let truth: Room
let seenBy: (who: string | null) => Room = () => truth
let lines: Record<string, ReturnType<typeof lineOf>[]> = {}
let asks: Ask[] = []
let holds = false
let lineAsks = 0
let linesShut = false
let slow: { path: string; says: (body: unknown, status?: number) => Promise<void> }[] = []
let holdsLines = false
let joining: () => Response | Promise<Response> = () => respond({ joined: true })

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const canRead = () => {
  const room = seenBy(account)
  return room.public || room.mine
}

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input), 'http://local')
  const path = url.pathname
  if (/\/(before|search)$|\/around\//.test(path) || init?.method === 'DELETE' || (holdsLines && path.endsWith('/messages')))
    return new Promise<Response>((done) => {
      const says = async (body: unknown, status = 200) => {
        done(respond(body, status))
        await settle()
      }
      slow.push({ path, says })
    })
  if (path.startsWith('/api/groups/join/')) return joining()
  if (path === '/api/me') return respond({ name: account })
  if (path === `/api/groups/${server}`) {
    const who = account
    const room = JSON.stringify(seenBy(who))
    if (!holds) {
      asks.push({ who, answer: async () => undefined, fail: async () => undefined })
      return new Response(room)
    }
    return new Promise<Response>((done) => {
      asks.push({
        who,
        answer: async () => {
          done(new Response(room))
          await settle()
        },
        fail: async (status) => {
          done(respond({ error: status === 404 ? 'no such group' : 'down' }, status))
          await settle()
        }
      })
    })
  }
  if (path.endsWith('/messages')) {
    lineAsks += 1
    return canRead() && !linesShut ? respond(Object.fromEntries(truth.channels.filter((c) => c.kind === 'text').map((c) => [c.name, lines[c.name as string] ?? []]))) : respond({ error: 'no such group' }, 404)
  }
  if (path.includes('/shield/config')) return respond({ enabled: {} })
  return respond([])
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, memberNewsAtom, reloadRoom, revokedInvitesAtom, roomAtom, roomErrorAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { presses } = await import('../src/infra/atoms/group-presses.ts')
const { store } = await import('../src/infra/store.ts')

const shown = () => store.get(roomAtom) as unknown as Room | null
const chat = () => serverChat(server)
const texts = () => store.get(chat().visibleLinesAtom).map((line) => line.text)
function link() {
  port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
  hear({ type: 'subbed', rev: 1, topics, refused: [], evicted: [] })
}

async function arrive(hold: boolean) {
  holds = hold
  enterRoom(server)
  chat().showChannel('general')
  await settle()
  if (!hold) assert.notEqual(shown(), null)
}
store.set(meAtom, 'ann')
startEvents()
link()
await settle()

beforeEach(async () => {
  account = 'ann'
  store.set(meAtom, 'ann')
  server = `club${++rooms}`
  truth = fullRoom(server)
  seenBy = () => truth
  lines = { general: [lineOf(1, 'line one')] }
  asks = []
  fresh = []
  holds = false
  lineAsks = 0
  linesShut = false
  slow = []
  holdsLines = false
})
afterEach(async () => {
  leaveRoom()
  await settle()
})
after(() => mock.timers.reset())


const seen = (who: string | null, more: Partial<Room> = {}): Room => ({ ...truth, mine: who === 'ann', ...(who === 'ann' ? {} : { roster: null, holders: null, pins: {} }), ...more })
const kept = () => [...chat().heldNow()].flatMap(([name, ids]) => (ids.size > 0 ? [name] : [])).sort()
const showing = async (name: string) => {
  chat().showChannel(name)
  await settle()
}
async function become(...steps: (string | null)[]) {
  for (const who of steps) {
    account = who
    store.set(meAtom, who)
    leaveRoom()
    enterRoom(server)
    await settle()
  }
}
async function membersOnly(shownFirst = 'general') {
  truth = { ...truth, public: false }
  lines = { general: [lineOf(1, 'line one'), lineOf(3, 'line three')], side: [lineOf(2, 'line two')] }
  seenBy = seen
  await arrive(false)
  await showing(shownFirst)
}

for (const [how, steps] of [['a guest', [null]], ['someone else', ['bob']], ['a guest, then someone else', [null, 'bob']]] as const)
  for (const first of ['general', 'side'])
    test(`the page starts clean for ${how}, #${first} open`, async () => {
      await membersOnly(first)
      assert.deepEqual(kept(), ['general', 'side'])
      await become(...steps)
      assert.equal(shown()?.mine, false)
      assert.deepEqual(kept(), [])
      assert.deepEqual(texts(), [])
      for (const other of ['side', 'general']) {
        await showing(other)
        assert.deepEqual(texts(), [])
        assert.equal(store.get(chat().waitingAtom), false)
      }
    })

test('a first answer that fails, then one that comes: the page starts clean', async () => {
  await membersOnly()
  holds = true
  asks = []
  await become('bob')
  await asks[0]!.fail(503)
  assert.equal(shown(), null)
  assert.equal(store.get(roomErrorAtom), 'down')
  void reloadRoom()
  await settle()
  const off = store.sub(roomAtom, () => shown() && assert.deepEqual(texts(), []))
  await asks[1]!.answer()
  off()
  assert.equal(shown()?.mine, false)
  assert.deepEqual(kept(), [])
})

for (const to of [null, 'bob'])
  test(`an open group keeps its lines for ${to ?? 'a guest'}`, async () => {
    lines = { general: [lineOf(1, 'line one')], side: [lineOf(2, 'line two')] }
    seenBy = seen
    await arrive(false)
    holdsLines = true
    const drawn: string[][] = []
    const off = store.sub(chat().visibleLinesAtom, () => drawn.push(texts()))
    await become(to)
    off()
    assert.deepEqual(texts(), ['line one'])
    assert.equal(drawn.some((one) => one.length === 0), false)
    assert.deepEqual(kept(), ['general', 'side'])
    await showing('side')
    assert.deepEqual(texts(), ['line two'])
  })

test('someone else who is a member keeps the lines', async () => {
  await membersOnly()
  seenBy = () => truth
  holdsLines = true
  await become('bob')
  assert.deepEqual(texts(), ['line one', 'line three'])
  assert.deepEqual(kept(), ['general', 'side'])
})

test('a channel the next answer does not list starts clean, the others stay', async () => {
  lines = { general: [lineOf(1, 'line one')], side: [lineOf(2, 'line two')] }
  seenBy = (who) => seen(who, who === 'ann' ? {} : { channels: [channel('general')] })
  await arrive(false)
  await showing('side')
  holdsLines = true
  await become(null)
  assert.deepEqual(kept(), ['general'])
  assert.deepEqual(texts(), [])
})

const page = (n: number) => ({ lines: [lineOf(n, 'line from before')] })
for (const [what, ask] of [
  ['older lines', () => void chat().loadOlder()],
  ['the lines around one', () => void chat().jumpToReply('5-0')],
  ['a search', () => void chat().search('line')]
] as const)
  for (const when of ['before', 'after'] as const)
    for (const to of [null, 'bob'])
      test(`${what} asked for before the change to ${to ?? 'a guest'}, landing ${when} the first answer: the page starts clean`, async () => {
        await membersOnly()
        ask()
        await settle()
        assert.equal(slow.length, 1)
        holds = true
        asks = []
        await become(to)
        if (when === 'before') await slow[0]!.says(page(5))
        await asks[0]!.answer()
        if (when === 'after') await slow[0]!.says(page(5))
        assert.equal(shown()?.mine, false)
        assert.deepEqual(texts(), [])
        assert.equal(store.get(chat().resultsAtom), null)
        assert.equal(store.get(chat().pinnedAtom), false)
        assert.deepEqual(kept(), [])
      })

for (const to of [null, 'bob'])
  test(`a delete refused after the change to ${to ?? 'a guest'}: the page stays clean`, async () => {
    await membersOnly()
    chat().deleteOwn(store.get(chat().linesAtom)[1]!)
    await settle()
    await become(to)
    await slow[0]!.says({ error: 'log in first' }, 401)
    assert.deepEqual(texts(), [])
  })

for (const to of [null, 'bob'])
  test(`a line that comes in after the change to ${to ?? 'a guest'}: the page stays clean until it may read`, async () => {
    await membersOnly()
    await become(to)
    const say = (n: number, name = 'general') => hear({ type: 'message', topic: `chat:${server}/${name}`, ...lineOf(n, 'a late line') })
    say(8)
    say(9, 'side')
    await settle()
    assert.deepEqual(kept(), [])
    truth = { ...truth, public: true }
    hear({ type: 'group', group: server, what: 'access', public: true })
    await settle()
    say(10)
    await settle()
    assert.deepEqual(texts(), ['line one', 'line three', 'a late line'])
  })

test('back in as before: the lines are waited for, then there', async () => {
  await membersOnly()
  await become(null, 'bob')
  assert.equal(store.get(chat().waitingAtom), false)
  holdsLines = true
  await become('ann')
  assert.equal(shown()?.mine, true)
  assert.equal(store.get(chat().waitingAtom), true)
  await slow[0]!.says(lines)
  assert.equal(store.get(chat().waitingAtom), false)
  assert.deepEqual(texts(), ['line one', 'line three'])
})

test('words typed before the change stay with their writer', async () => {
  await membersOnly()
  chat().setDraft('half a line')
  await become(null)
  assert.equal(store.get(chat().draftAtom), '')
  await become('bob')
  assert.equal(store.get(chat().draftAtom), '')
  await become('ann')
  assert.equal(store.get(chat().draftAtom), 'half a line')
})

test('opened lines are opened afresh after the change', async () => {
  await membersOnly()
  seenBy = () => truth
  chat().putSealed('general', [{ ...lineOf(7, 'an opened line'), id: 's7', sealed: { v: 1 }, lock: 'ok' } as never])
  assert.equal(texts().includes('an opened line'), true)
  holdsLines = true
  await become('bob')
  assert.deepEqual(texts(), ['line one', 'line three', ''])
})

for (const how of ['leaving the group', 'a log out'])
  test(`the lists of a visit end with ${how}`, async () => {
    await membersOnly()
    hear({ type: 'group', group: server, what: 'banned', who: 'bob', members: 2, reason: '' })
    hear({ type: 'group', group: server, what: 'left', who: 'cy', members: 1 })
    store.set(revokedInvitesAtom, new Set(['abc']))
    await settle()
    assert.deepEqual([...store.get(memberNewsAtom)], [['bob', 'banned'], ['cy', 'left']])
    if (how === 'a log out') store.set(meAtom, null)
    leaveRoom()
    await settle()
    assert.deepEqual([store.get(memberNewsAtom).size, store.get(revokedInvitesAtom).size], [0, 0])
  })

const broken = (): Response => {
  throw new TypeError('Failed to fetch')
}
for (const when of ['before', 'after'])
  test(`a join without an answer, lost ${when} the account leaves, is not looked up by the next visit`, async () => {
    let fails: () => void = () => undefined
    joining = when === 'before' ? broken : () => new Promise((_, lost) => (fails = () => lost(new TypeError('Failed to fetch'))))
    seenBy = (who) => seen(who, { mine: false })
    await arrive(false)
    const first = presses.joinByCode(server, 'abc', true).catch((err: unknown) => String(err))
    await settle()
    await become(null)
    fails()
    await first
    seenBy = () => truth
    await become('ann')
    joining = () => respond({ error: 'invite not found' }, 404)
    assert.equal(await presses.joinByCode(server, 'abc', true).then(() => 'joined', (err: Error) => err.message), 'invite not found')
  })

test('a join without an answer is looked up when it is refused in the same visit', async () => {
  joining = broken
  seenBy = (who) => seen(who, { mine: false })
  await arrive(false)
  const first = presses.joinByCode(server, 'abc', true).catch((err: unknown) => String(err))
  await settle()
  await first
  truth = { ...truth, mine: true }
  seenBy = () => truth
  void reloadRoom()
  await settle()
  joining = () => respond({ error: 'invite not found' }, 404)
  assert.deepEqual(await presses.joinByCode(server, 'abc', true), { pending: false })
})
