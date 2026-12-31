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
type Ask = { who: string | null; answer: () => Promise<void>; fail: (status: number) => Promise<void>; say: (reply: Response) => Promise<void>; cut: () => Promise<void> }
type Click = { what: string; lands: () => void; says: (status?: number) => Promise<void> }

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
let clicks: Click[] = []
let edits: ((done: Frame) => Promise<void>)[] = []

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const canRead = () => {
  const room = seenBy(account)
  return room.public || room.mine
}

function click(method: string, path: string): Promise<Response> {
  const [, channel] = path.match(/\/channels\/([^/]+)\/mute$/) ?? []
  const [, home, line] = path.match(/\/channels\/([^/]+)\/pins\/([^/]+)$/) ?? []
  const on = method !== 'DELETE'
  const lands = () => {
    if (home && line) {
      const others = (truth.pins[home] ?? []).filter((id) => id !== line)
      truth = { ...truth, pins: { ...truth.pins, [home]: on ? [line, ...others] : others } }
    } else if (!channel) truth = { ...truth, favorite: on }
    else truth = { ...truth, muted: [...truth.muted.filter((c) => c !== channel), ...(on ? [channel] : [])].sort() }
  }
  return new Promise((done) => {
    const says = async (status = 204) => {
      done(status === 204 ? new Response(null, { status }) : respond({ error: 'down' }, status))
      await settle()
    }
    clicks.push({ what: `${method} ${channel ?? line ?? 'favorite'}`, lands, says })
  })
}

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input), 'http://local')
  const path = url.pathname
  if (/\/(mute|favorite|pins\/[^/]+)$/.test(path)) return click(init?.method ?? 'GET', path)
  if (init?.method === 'PUT' && /\/channels\/\w+$/.test(path))
    return new Promise<Response>((done) => {
      edits.push(async (body) => {
        done(respond(body))
        await settle()
      })
    })
  if (path === '/api/me') return respond({ name: account })
  if (path === `/api/groups/${server}`) {
    const who = account
    const room = JSON.stringify(seenBy(who))
    if (!holds) {
      asks.push({ who, answer: async () => undefined, fail: async () => undefined, say: async () => undefined, cut: async () => undefined })
      return new Response(room)
    }
    return new Promise<Response>((done, lose) => {
      asks.push({
        who,
        answer: async () => {
          done(new Response(room))
          await settle()
        },
        fail: async (status) => {
          done(respond({ error: status === 404 ? 'no such group' : 'down' }, status))
          await settle()
        },
        say: async (reply) => {
          done(reply)
          await settle()
        },
        cut: async () => {
          lose(new TypeError('failed to fetch'))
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
const { channelRenamesAtom, editChannel, enterRoom, leaveRoom, modListEventAtom, reloadRoom, roomAtom, roomErrorAtom, roomGoneAtom, savedInRoom, setChannelMuted, setPinned } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { groupsAtom, myServersAtom, setGroupFavorite } = await import('../src/infra/atoms/groups-atoms.ts')
const { prefetchRoute } = await import('../src/infra/prefetch.ts')
const { accountAtom, meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { groupPath } = await import('../src/infra/group-slugs.ts')
const { store } = await import('../src/infra/store.ts')
const { IDLE, voiceCallAtom } = await import('../src/infra/atoms/voice-state.ts')
const { callRoomAtom } = await import('../src/infra/atoms/call-room-atoms.ts')
const { channelAfter, seenOf } = await import('../src/infra/room-changes.ts')

const shown = () => store.get(roomAtom) as unknown as Room | null
const chat = () => serverChat(server)
const texts = () => store.get(chat().visibleLinesAtom).map((line) => line.text)
const names = () => shown()?.channels.map((c) => c.name)
const people = () => shown()?.roster?.map((m) => m.name)
const tell = async (change: Frame) => {
  hear({ type: 'group', group: server, ...change })
  await settle()
}
const happens = async (change: Frame, next: Partial<Room>) => {
  truth = { ...truth, ...next }
  await tell(change)
}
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
async function openThenAsk() {
  await arrive(false)
  asks = []
  holds = true
  void reloadRoom()
  await settle()
  assert.equal(asks.length, 1)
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
  clicks = []
  edits = []
})
afterEach(async () => {
  leaveRoom()
  await settle()
})
after(() => mock.timers.reset())

test('someone joins, a channel is added and the about changes while the first answer is on its way: all three show', async () => {
  await arrive(true)
  const old = asks[0]!
  await happens({ what: 'joined', who: 'dan', avatar: null, joined: 9, members: 4 }, { members: 4, roster: [...truth.roster!, row('dan', { joined: 9 })] })
  await happens({ what: 'channel', channel: channel('fresh') }, { channels: [...truth.channels, channel('fresh')] })
  await happens({ what: 'about', about: 'new words' }, { about: 'new words' })
  assert.equal(shown(), null)
  await old.answer()
  assert.deepEqual({ people: people(), members: shown()?.members, names: names(), about: shown()?.about }, { people: ['ann', 'bob', 'cy', 'dan'], members: 4, names: ['general', 'side', 'talk', 'fresh'], about: 'new words' })
  assert.equal(asks.length, 1)
})

const outsider = () => {
  truth = { ...truth, mine: false, roster: truth.roster!.filter((m) => m.name !== 'ann'), members: 2 }
  const open = truth
  const shut = { ...open, public: false, roster: null, holders: null, channels: open.channels.map((c) => ({ ...c })), pins: {} }
  return { open, shut }
}

test('turned private and public again, the older answer lands last: the page stays public with its lines', async () => {
  const { open, shut } = outsider()
  await arrive(false)
  asks = []
  holds = true
  await happens({ what: 'access', public: false }, shut)
  await happens({ what: 'access', public: true }, open)
  assert.equal(asks.length, 2)
  await asks[1]!.answer()
  assert.equal(shown()?.public, true)
  await asks[0]!.answer()
  assert.equal(shown()?.public, true)
  assert.deepEqual(people(), ['bob', 'cy'])
  assert.deepEqual(texts(), ['line one'])
  assert.equal(asks.length, 2)
})

const seat = { name: 'cy', uid: 'u-cy', since: 1_000_000, muted: false, avatar: null }
const roleFact = { id: 'r1', name: 'team', color: '#61afef', perms: PERMS, cooldown: 5 }
const kinds: [string, Frame, (was: Room) => Partial<Room>, ((was: Room) => Partial<Room>)?][] = [
  ['joined', { what: 'joined', who: 'dan', avatar: 4, joined: 9, members: 4 }, (was) => ({ members: 4, roster: [...was.roster!, row('dan', { avatar: 4, joined: 9 })] })],
  ['left', { what: 'left', who: 'bob', by: 'leave', members: 2 }, (was) => ({ members: 2, roster: was.roster!.filter((m) => m.name !== 'bob'), holders: {} })],
  ['banned', { what: 'banned', who: 'bob', reason: 'spam', members: 2 }, (was) => ({ members: 2, roster: was.roster!.filter((m) => m.name !== 'bob'), holders: {} })],
  ['channel', { what: 'channel', channel: channel('fresh') }, (was) => ({ channels: [...was.channels, channel('fresh')] })],
  ['unchannel', { what: 'unchannel', channel: 'side' }, (was) => ({ channels: was.channels.filter((c) => c.name !== 'side') })],
  ['channel_cooldown', { what: 'channel_cooldown', channel: 'side', cooldown: 30 }, (was) => ({ channels: was.channels.map((c) => (c.name === 'side' ? { ...c, cooldown: 30 } : c)) })],
  ['channel_about', { what: 'channel_about', channel: 'side', about: 'chatter' }, (was) => ({ channels: was.channels.map((c) => (c.name === 'side' ? { ...c, about: 'chatter' } : c)) })],
  ['channel_order', { what: 'channel_order', order: ['side', 'general', 'talk'] }, (was) => ({ channels: [was.channels[1]!, was.channels[0]!, was.channels[2]!] })],
  ['about', { what: 'about', about: 'new words' }, () => ({ about: 'new words' })],
  ['title', { what: 'title', title: 'new title', renamed_at: 7, slug: 'newslug' }, () => ({ title: 'new title', renamed_at: 7, slug: 'newslug' })],
  ['badge', { what: 'badge', badge: 'new', badge_changed_at: 7 }, () => ({ badge: 'new', badge_changed_at: 7 })],
  ['tab_title', { what: 'tab_title', tab_title: 'tab' }, () => ({ tab_title: 'tab' })],
  ['color', { what: 'color', color: '#61afef', text_color: '#ffffff' }, () => ({ color: '#61afef', text_color: '#ffffff' })],
  ['access', { what: 'access', public: false }, () => ({ public: false })],
  ['adult', { what: 'adult', adult: true, locked: true }, () => ({ adult: true, adult_locked: true })],
  ['order', { what: 'order', order: 'joined' }, () => ({ member_order: 'joined' })],
  ['icon', { what: 'icon', icon: 5 }, () => ({ icon: 5 })],
  ['banner', { what: 'banner', banner: 5 }, () => ({ banner: 5 })],
  ['role', { what: 'role', role: roleFact, channels_changed: false }, (was) => ({ roles: [{ ...CREW, ...roleFact }], roster: was.roster!.map((m) => (m.name === 'bob' ? { ...m, roles: [held({ ...CREW, ...roleFact })] } : m)) })],
  ['unrole', { what: 'unrole', id: 'r1', channels_changed: false }, (was) => ({ roles: [], roster: was.roster!.map((m) => ({ ...m, roles: [] })), holders: {} })],
  ['held', { what: 'held', who: 'cy', role: held(CREW) }, (was) => ({ roster: was.roster!.map((m) => (m.name === 'cy' ? { ...m, roles: [held(CREW)] } : m)), holders: { r1: ['bob', 'cy'] } })],
  ['unheld', { what: 'unheld', who: 'bob', id: 'r1' }, (was) => ({ roster: was.roster!.map((m) => ({ ...m, roles: [] })), holders: {} })],
  ['owner', { what: 'owner', who: 'cy', owner: true }, (was) => ({ roster: [row('cy', { owner: true }), was.roster![0]!, was.roster![1]!] })],
  ['owner_role', { what: 'owner_role', name: 'boss' }, () => ({ owner_role: 'boss' })],
  ['timeout', { what: 'timeout', who: 'cy', until: 2000 }, (was) => ({ roster: was.roster!.map((m) => (m.name === 'cy' ? { ...m, timeout: 2000 } : m)) })],
  ['pin', { what: 'pin', channel: 'general', id: '2-0' }, () => ({ pins: { general: ['2-0', '1-0'] } })],
  ['unpin', { what: 'unpin', channel: 'general', id: '1-0' }, () => ({ pins: {} })],
  ['voice', { what: 'voice', who: 'cy', uid: 'u-cy', channel: 'talk', muted: false, avatar: null }, () => ({ voice: { talk: [seat] } })],
  ['epoch', { what: 'epoch', epoch: 2, by: 'bob', reason: 'manual' }, (was) => ({ shield: { ...was.shield, epoch: 2, rotate_since: null } }), () => ({ public: false, shield: SHIELD })],
  ['rotate', { what: 'rotate', reason: 'leave', since: 5 }, (was) => ({ shield: { ...was.shield, rotate_since: 5 } }), () => ({ public: false, shield: SHIELD })],
  ['keepers', { what: 'keepers', keepers: ['ann'] }, (was) => ({ shield: { ...was.shield, keepers: ['ann'], keeper: true } }), () => ({ public: false, shield: SHIELD })]
]
const SHIELD = { id: 's1', epoch: 1, rotate_since: null, keeper: false, keepers: ['bob'], pending_count: 0 }
const plain = (room: Room | null) => {
  if (!room) return room
  const { voice, ...rest } = room
  return JSON.parse(JSON.stringify({ ...rest, voice: Object.fromEntries(Object.entries(voice ?? {}).map(([c, seats]) => [c, (seats as { name: string }[]).map((s) => s.name)])) })) as object
}

for (const [what, change, next, start] of kinds)
  for (const [when, begin] of [['the first answer is', () => arrive(true)], ['a later answer is', openThenAsk]] as const)
    for (const read of ['before', 'after'] as const)
      test(`${what} heard while ${when} on its way, the answer read ${read} it: the page is as a fresh one`, async () => {
        if (start) truth = { ...truth, ...start(truth) }
        const changed = { ...truth, ...next(truth) }
        if (read === 'after') truth = changed
        await begin()
        truth = changed
        await tell(change)
        await asks[0]!.answer()
        assert.deepEqual(plain(shown()), plain(changed))
        assert.equal(asks.length, 1)
      })

test('someone the answer already has keeps their role and their mark', async () => {
  truth.roster = [...truth.roster!, row('dan', { roles: [held(CREW)], possible_alt: true })]
  truth.members = 4
  await arrive(true)
  await tell({ what: 'joined', who: 'dan', avatar: null, joined: 1, members: 4 })
  await asks[0]!.answer()
  assert.deepEqual(shown()?.roster?.find((m) => m.name === 'dan'), row('dan', { roles: [held(CREW)], possible_alt: true }))
})

test('changes undo each other in the order they were heard', async () => {
  await arrive(true)
  await tell({ what: 'joined', who: 'dan', avatar: null, joined: 9, members: 4 })
  await tell({ what: 'left', who: 'dan', by: 'leave', members: 3 })
  await tell({ what: 'left', who: 'cy', by: 'leave', members: 2 })
  await tell({ what: 'joined', who: 'cy', avatar: 8, joined: 10, members: 3 })
  await tell({ what: 'unchannel', channel: 'side' })
  await tell({ what: 'channel', channel: channel('side', { uid: 'u-2' }) })
  await tell({ what: 'voice', who: 'bob', uid: 'u-bob', channel: 'side2' })
  await tell({ what: 'channel', channel: channel('side2', { kind: 'voice' }) })
  await asks[0]!.answer()
  assert.deepEqual(people(), ['ann', 'bob', 'cy'])
  assert.equal(shown()?.members, 3)
  assert.equal(shown()?.roster?.find((m) => m.name === 'cy')?.avatar, 8)
  assert.deepEqual(shown()?.channels.map((c) => c.uid), ['u-general', 'u-talk', 'u-2', 'u-side2'])
  assert.deepEqual(Object.keys(shown()?.voice ?? {}), ['side2'])
})

test('a busy group asks once however much is heard', async () => {
  await arrive(true)
  for (let i = 0; i < 60; i++) await tell({ what: 'joined', who: `new${i}`, avatar: null, joined: 10 + i, members: 4 + i })
  await tell({ what: 'about', about: 'new words' })
  await asks[0]!.answer()
  assert.equal(asks.length, 1)
  assert.equal(shown()?.roster?.length, 63)
  assert.equal(shown()?.members, 63)
})

const askers: [string, Frame][] = [
  ['the reader joined', { what: 'joined', who: 'ann', avatar: null, joined: 9, members: 4 }],
  ['the reader got a role', { what: 'held', who: 'ann', role: held(CREW) }],
  ['the reader lost a role', { what: 'unheld', who: 'ann', id: 'r1' }],
  ['the reader became an owner', { what: 'owner', who: 'ann', owner: true }],
  ["a role's channels changed", { what: 'role', role: roleFact, channels_changed: true }],
  ['a role that kept a channel went', { what: 'unrole', id: 'r1', channels_changed: true }],
  ['the group turned encrypted', { what: 'shield', shield_id: 's1', epoch: 1 }],
  ['the reader asked to join', { what: 'join_request', name: 'ann' }],
  ['the reader took an ask back', { what: 'join_handled', name: 'ann', approved: false }]
]
for (const [what, change] of askers)
  test(`${what} during the first answer: asked once more, and the second answer is the one that stays`, async () => {
    await arrive(true)
    await tell(change)
    assert.equal(asks.length, 1)
    truth = { ...truth, about: 'as it is now' }
    await asks[0]!.answer()
    assert.equal(asks.length, 2)
    await asks[1]!.answer()
    assert.equal(shown()?.about, 'as it is now')
    assert.equal(asks.length, 2)
  })

test("somebody else's ask to join asks nothing", async () => {
  await arrive(true)
  await tell({ what: 'join_request', name: 'cy' })
  await tell({ what: 'join_handled', name: 'cy', approved: false })
  await asks[0]!.answer()
  assert.equal(asks.length, 1)
})

test('many changes that need another answer still ask for one', async () => {
  await arrive(true)
  for (const [, change] of askers) await tell(change)
  for (const [, change] of askers) await tell(change)
  await asks[0]!.answer()
  assert.equal(asks.length, 2)
  await asks[1]!.answer()
  await settle(60_000)
  assert.equal(asks.length, 2)
})

for (const [what, change] of [['the member order changed', { what: 'order', order: 'joined' }], ['someone further down became an owner', { what: 'owner', who: 'zed', owner: true }]] as const)
  for (const [when, begin] of [['the first answer', () => arrive(true)], ['a later answer', openThenAsk]] as const)
    test(`${what} during ${when} of a long list: asked once more`, async () => {
      truth.roster_next = 'cy'
      await begin()
      await tell(change)
      await asks[0]!.answer()
      assert.equal(asks.length, 2)
      truth = { ...truth, about: 'as it is now' }
      await asks[1]!.answer()
      assert.equal(asks.length, 2)
    })

test('an older answer that lands last is ignored whatever it says', async () => {
  await openThenAsk()
  truth = { ...truth, about: 'second' }
  void reloadRoom()
  await settle()
  await asks[1]!.answer()
  const now = shown()
  await asks[0]!.answer()
  assert.equal(shown(), now)
  assert.equal(shown()?.about, 'second')
})

test('an older ask that fails last says nothing', async () => {
  await openThenAsk()
  void reloadRoom()
  await settle()
  await asks[1]!.answer()
  await asks[0]!.fail(500)
  assert.equal(store.get(roomErrorAtom), '')
})

test('the later ask fails: the older answer is used, with what was heard', async () => {
  await openThenAsk()
  await tell({ what: 'about', about: 'new words' })
  void reloadRoom()
  await settle()
  await asks[1]!.fail(500)
  assert.equal(shown()?.about, 'new words')
  await asks[0]!.answer()
  assert.equal(shown()?.about, 'new words')
  assert.equal(store.get(roomErrorAtom), '')
})

test('answers in the order they were asked both land', async () => {
  await openThenAsk()
  truth = { ...truth, about: 'second' }
  void reloadRoom()
  await settle()
  await asks[0]!.answer()
  assert.equal(shown()?.about, 'old words')
  await asks[1]!.answer()
  assert.equal(shown()?.about, 'second')
})

test('a group deleted during the first answer is shown as deleted', async () => {
  await arrive(true)
  await tell({ what: 'deleted' })
  await asks[0]!.answer()
  assert.equal(store.get(roomGoneAtom), true)
})

test('opened to everyone during the first answer: the lines come', async () => {
  const { open, shut } = outsider()
  truth = shut
  await arrive(true)
  assert.deepEqual(texts(), [])
  await happens({ what: 'access', public: true }, open)
  await asks[0]!.answer()
  assert.equal(shown()?.public, true)
  assert.deepEqual(texts(), ['line one'])
  await asks[1]!.answer()
  assert.deepEqual(people(), ['bob', 'cy'])
  assert.deepEqual(texts(), ['line one'])
  assert.equal(asks.length, 2)
})

test('closed to everyone during the first answer: only members read on', async () => {
  const { shut } = outsider()
  await arrive(true)
  await happens({ what: 'access', public: false }, shut)
  await asks[0]!.answer()
  assert.equal(shown()?.public, false)
  await asks[1]!.answer()
  assert.equal(shown()?.public, false)
  assert.equal(shown()?.roster, null)
  assert.equal(asks.length, 2)
})

for (const read of ['before', 'after'] as const)
  test(`joined a private group in another tab during the first answer, read ${read} it: the lines come`, async () => {
    const joined = { ...truth, public: false }
    truth = read === 'after' ? joined : { ...joined, mine: false, roster: null, holders: null }
    linesShut = true
    await arrive(true)
    linesShut = false
    truth = joined
    await tell({ what: 'joined', who: 'ann', avatar: null, joined: 9, members: 3 })
    await asks[0]!.answer()
    await asks[1]!.answer()
    assert.deepEqual(texts(), ['line one'])
    assert.equal(asks.length, 2)
  })

test('opened to everyone and a channel renamed during the first answer: the lines come', async () => {
  const { open, shut } = outsider()
  truth = shut
  await arrive(true)
  await happens({ what: 'access', public: true }, open)
  await happens({ what: 'channel_renamed', channel: 'side', name: 'aside' }, { channels: [channel('general'), channel('aside'), channel('talk', { kind: 'voice' })] })
  await asks[0]!.answer()
  assert.equal(shown(), null)
  await asks[1]!.answer()
  await asks[2]!.answer()
  assert.deepEqual(names(), ['general', 'aside', 'talk'])
  assert.deepEqual(texts(), ['line one'])
  assert.equal(asks.length, 3)
})

test('a channel made during the first answer is followed and shows the lines said in it', async () => {
  await arrive(true)
  fresh = []
  lineAsks = 0
  lines.fresh = [lineOf(5, 'first here')]
  await happens({ what: 'channel', channel: channel('fresh') }, { channels: [...truth.channels, channel('fresh')] })
  await asks[0]!.answer()
  chat().showChannel('fresh')
  await settle()
  assert.deepEqual(texts(), ['first here'])
  assert.equal(lineAsks, 1)
  assert.deepEqual(fresh, [`chat:${server}/*`])
})

test('a channel deleted before its name was reused stays under the new name', async () => {
  await arrive(true)
  truth = { ...truth, channels: [channel('general'), channel('talk', { kind: 'voice' }), channel('side')] }
  await tell({ what: 'unchannel', channel: 'side' })
  await tell({ what: 'channel_renamed', channel: 'old', name: 'side' })
  await asks[0]!.answer()
  await asks[1]!.answer()
  assert.deepEqual(names(), ['general', 'talk', 'side'])
  assert.equal(asks.length, 2)
})

const mineOf = (who: string | null): Room => ({ ...truth, mine: who !== null, about: `for ${who ?? 'a guest'}` })
for (const [from, to] of [['ann', null], [null, 'bob'], ['ann', 'bob']] as const)
  for (const how of ['answers', 'fails'] as const)
    test(`${from ?? 'a guest'} becomes ${to ?? 'a guest'} with an answer on its way, the new ask ${how}: nobody sees the other's answer`, async () => {
      seenBy = mineOf
      account = from
      store.set(meAtom, from)
      await arrive(true)
      const seen: string[] = []
      await tell({ what: 'joined', who: 'dan', avatar: null, joined: 9, members: 4 })
      account = to
      store.set(meAtom, to)
      const off = store.sub(roomAtom, () => seen.push(shown()?.about ?? ''))
      leaveRoom()
      enterRoom(server)
      await settle()
      assert.deepEqual(asks.map((ask) => ask.who), [from, to])
      if (how === 'answers') await asks[1]!.answer()
      else await asks[1]!.fail(500)
      await asks[0]!.answer()
      off()
      assert.equal(seen.includes(`for ${from ?? 'a guest'}`), false)
      assert.equal(shown()?.about, how === 'answers' ? `for ${to ?? 'a guest'}` : undefined)
      if (how === 'answers') assert.deepEqual(people(), ['ann', 'bob', 'cy'])
      else assert.equal(store.get(roomErrorAtom), 'down')
    })

test('an answer for the account before is not shown even before the page starts over', async () => {
  seenBy = mineOf
  await arrive(true)
  const before = store.get(accountAtom)
  account = 'bob'
  store.set(meAtom, 'bob')
  assert.notEqual(store.get(accountAtom), before)
  await asks[0]!.answer()
  assert.equal(shown(), null)
})

const phase = (now: string) => port.onmessage?.({ data: { kind: 'phase', phase: now } })
const comesBack: [string, () => Promise<void>][] = [
  ['opens again', async () => {
    phase('closed')
    await settle()
    link()
    await settle()
  }],
  ['resumes', async () => {
    port.onmessage?.({ data: { kind: 'resumed' } })
    await settle()
  }]
]

const back = comesBack[0]![1]

const page = document as unknown as EventTarget & { visibilityState: string }
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 250) await settle(Math.min(250, left))
}
async function failFor(ms: number): Promise<number[]> {
  const gaps: number[] = []
  let done = asks.length - 1
  let at = Date.now()
  for (const end = Date.now() + ms; Date.now() < end; await settle(250)) {
    if (asks.length === done) continue
    gaps.push(Date.now() - at)
    at = Date.now()
    await asks[done++]!.fail(500)
  }
  return gaps
}
const returns: [string, () => Promise<void>][] = [
  ...comesBack.map(([how, comes]): [string, () => Promise<void>] => [`the link ${how}`, comes]),
  ...['online', 'focus', 'pageshow'].map((type): [string, () => Promise<void>] => [`the window says ${type}`, async () => {
    heard.dispatchEvent(new Event(type))
    await settle()
  }]),
  ['the tab is shown again', async () => {
    page.dispatchEvent(new Event('visibilitychange'))
    await settle()
  }]
]

for (const [how, back] of comesBack) {
  test(`the link ${how} during the first answer: that answer shows at once and one newer answer stays`, async () => {
    await arrive(true)
    truth = { ...truth, about: 'new words' }
    const old = asks[0]!
    await back()
    assert.equal(asks.length, 1)
    truth = { ...truth, about: 'newest words' }
    await back()
    await back()
    await old.answer()
    assert.equal(shown()?.about, 'old words')
    assert.equal(asks.length, 2)
    await asks[1]!.answer()
    assert.equal(shown()?.about, 'newest words')
    await settle(60_000)
    assert.equal(asks.length, 2)
  })

  test(`the link ${how} during a first answer that fails: asked once more`, async () => {
    await arrive(true)
    await back()
    await asks[0]!.fail(500)
    assert.equal(asks.length, 2)
    await asks[1]!.answer()
    assert.equal(shown()?.about, 'old words')
    assert.equal(store.get(roomErrorAtom), '')
    assert.equal(asks.length, 2)
  })
}

test('the link comes back during a first answer and every ask fails: asked again at once, then less and less often', async () => {
  await arrive(true)
  await back()
  await asks[0]!.fail(500)
  assert.equal(asks.length, 2)
  const gaps = await failFor(300_000)
  assert.ok(asks.length >= 8 && asks.length <= 18, `${asks.length} asks in five minutes`)
  assert.ok(gaps.at(-1)! > 20_000)
  assert.equal(store.get(roomErrorAtom), 'down')
})

test('the link comes back and a channel is renamed during the first answer: asked once more', async () => {
  await arrive(true)
  await back()
  await happens({ what: 'channel_renamed', channel: 'side', name: 'aside' }, { channels: [channel('general'), channel('aside'), channel('talk', { kind: 'voice' })] })
  await asks[0]!.answer()
  await asks[1]!.answer()
  assert.deepEqual(names(), ['general', 'aside', 'talk'])
  assert.equal(asks.length, 2)
})

test('with the link open all along a group asks once', async () => {
  await arrive(true)
  await asks[0]!.answer()
  await settle(60_000)
  assert.equal(asks.length, 1)
})

test('the link comes back during the first answer, then the reader leaves: the old answer is dropped and nothing more is asked', async () => {
  await arrive(true)
  await back()
  leaveRoom()
  await asks[0]!.answer()
  assert.equal(shown(), null)
  assert.equal(asks.length, 1)
})

test('the link comes back during the first answer, then another group is opened: only that group shows, asked once', async () => {
  await arrive(true)
  const old = asks[0]!
  await back()
  server = `club${++rooms}`
  truth = fullRoom(server)
  asks = []
  await arrive(true)
  await old.answer()
  assert.equal(shown(), null)
  await asks[0]!.answer()
  assert.equal(shown()?.name, server)
  assert.equal(asks.length, 1)
})

test('the link comes back during the first answer, then the account changes: the old answer is dropped', async () => {
  seenBy = mineOf
  await arrive(true)
  await back()
  account = 'bob'
  store.set(meAtom, 'bob')
  await asks[0]!.answer()
  assert.equal(shown(), null)
  assert.equal(asks.length, 1)
  leaveRoom()
  enterRoom(server)
  await settle()
  await asks[1]!.answer()
  assert.equal(shown()?.about, 'for bob')
  assert.equal(asks.length, 2)
})

test('a first answer that fails is asked for again without anything happening, and the group shows', async () => {
  await arrive(true)
  await asks[0]!.fail(503)
  assert.equal(store.get(roomErrorAtom), 'down')
  await pass(1_000)
  assert.equal(asks.length, 2)
  assert.equal(store.get(roomErrorAtom), 'down')
  await asks[1]!.answer()
  assert.deepEqual(names(), ['general', 'side', 'talk'])
  assert.deepEqual(texts(), ['line one'])
  assert.equal(store.get(roomErrorAtom), '')
  await pass(120_000)
  for (const [, comes] of returns.slice(2)) await comes()
  assert.equal(asks.length, 2)
  assert.equal(lineAsks, 1)
})

for (const [how, comes] of returns)
  test(`a group that failed to load is asked for once when ${how}`, async () => {
    await arrive(true)
    await asks[0]!.fail(503)
    await failFor(60_000)
    const failed = asks.length
    for (let i = 0; i < 240 && asks.length === failed; i++) await settle(250)
    assert.equal(asks.length, failed + 1)
    const last = asks.length
    await asks[last - 1]!.fail(503)
    await comes()
    await comes()
    await pass(2_000)
    assert.equal(asks.length, last + 1)
    await comes()
    await pass(3_000)
    assert.equal(asks.length, last + 1)
    await asks[last]!.answer()
    assert.equal(shown()?.about, 'old words')
    assert.equal(store.get(roomErrorAtom), '')
  })

for (const status of [401, 403, 404])
  test(`a ${status} is an answer: the group is not asked for again, whatever comes back`, async () => {
    await arrive(true)
    await asks[0]!.fail(status)
    const words = store.get(roomErrorAtom)
    assert.equal(words, status === 404 ? 'no such group' : 'down')
    await pass(120_000)
    for (const [, comes] of returns) {
      await comes()
      await pass(3_000)
    }
    assert.equal(asks.length, 1)
    assert.equal(store.get(roomErrorAtom), words)
  })

test('a group that failed and then turns out to be gone is left alone', async () => {
  await arrive(true)
  await asks[0]!.fail(503)
  await pass(1_000)
  await asks[1]!.fail(404)
  await pass(120_000)
  for (const [, comes] of returns) await comes()
  await pass(3_000)
  assert.equal(asks.length, 2)
  assert.equal(store.get(roomErrorAtom), 'no such group')
})

test('a hidden page does not ask for a group that failed, and asks once when it is looked at', async () => {
  await arrive(true)
  await asks[0]!.fail(503)
  page.visibilityState = 'hidden'
  await pass(120_000)
  await back()
  assert.equal(asks.length, 1)
  page.visibilityState = 'visible'
  await returns.at(-1)![1]()
  assert.equal(asks.length, 2)
  await asks[1]!.answer()
  assert.notEqual(shown(), null)
})

test('a group that failed and was left is not asked for again', async () => {
  await arrive(true)
  await asks[0]!.fail(503)
  leaveRoom()
  await pass(60_000)
  for (const [, comes] of returns) await comes()
  assert.equal(asks.length, 1)
})

test('one of two asks fails while the other runs: no third is made', async () => {
  await arrive(true)
  void reloadRoom()
  await settle()
  await asks[1]!.fail(503)
  await pass(8_000)
  assert.equal(asks.length, 2)
  await asks[0]!.answer()
  assert.equal(shown()?.about, 'old words')
  await pass(30_000)
  assert.equal(asks.length, 2)
})

test('opened to everyone between a failed load and the next one: the lines come', async () => {
  const { open, shut } = outsider()
  truth = shut
  await arrive(true)
  await asks[0]!.fail(503)
  await happens({ what: 'access', public: true }, open)
  await pass(1_000)
  await asks[1]!.answer()
  assert.deepEqual(texts(), ['line one'])
  assert.equal(lineAsks, 2)
  assert.equal(asks.length, 2)
})

for (const [from, to] of [['ann', null], [null, 'bob'], ['ann', 'bob']] as const) {
  const was = from ?? 'a guest'
  const now = to ?? 'a guest'
  const become = () => {
    account = to
    store.set(meAtom, to)
  }
  const watch = () => {
    const seen: string[] = []
    const off = store.sub(roomAtom, () => seen.push(shown()?.about ?? ''))
    return { seen, off }
  }
  const fails = async () => {
    seenBy = mineOf
    account = from
    store.set(meAtom, from)
    await arrive(true)
    await asks[0]!.fail(503)
  }

  test(`${was} becomes ${now} while a failed group waits its turn: asked once, for ${now}`, async () => {
    await fails()
    become()
    leaveRoom()
    enterRoom(server)
    await pass(8_000)
    assert.deepEqual(asks.map((ask) => ask.who), [from, to])
    await asks[1]!.answer()
    assert.equal(shown()?.about, `for ${now}`)
  })

  for (const how of ['answers', 'fails'] as const)
    test(`${was} becomes ${now} while the second ask runs and the new one ${how}: nobody sees the other's answer`, async () => {
      await fails()
      await pass(1_000)
      assert.equal(asks.length, 2)
      const { seen, off } = watch()
      become()
      leaveRoom()
      enterRoom(server)
      await settle()
      if (how === 'answers') await asks[2]!.answer()
      else await asks[2]!.fail(503)
      await asks[1]!.answer()
      if (how === 'fails') {
        assert.equal(shown(), null)
        await pass(1_000)
        await asks[3]!.answer()
      }
      off()
      assert.equal(seen.includes(`for ${was}`), false)
      assert.equal(shown()?.about, `for ${now}`)
    })
}

test('another tab signs in as someone else while the second ask runs and who it is cannot be asked: the answer waits', async () => {
  seenBy = mineOf
  await arrive(true)
  await asks[0]!.fail(503)
  account = 'bob'
  store.set(viewerUnsureAtom, true)
  await pass(60_000)
  assert.equal(asks.length, 1)
  store.set(viewerUnsureAtom, false)
  await pass(100)
  assert.equal(asks.length, 2)
  store.set(viewerUnsureAtom, true)
  await asks[1]!.answer()
  assert.equal(shown(), null)
  assert.equal(store.get(roomErrorAtom), 'down')
  await pass(60_000)
  assert.equal(asks.length, 2)
  account = 'ann'
  store.set(viewerUnsureAtom, false)
  await pass(2_500)
  await asks[2]!.answer()
  assert.equal(shown()?.about, 'for ann')
  assert.equal(asks.length, 3)
})

const mute = async (name: string, on: boolean) => {
  void setChannelMuted(server, name, on).catch(() => undefined)
  await settle()
}
const star = async (on: boolean) => {
  void setGroupFavorite(server, on)
  await settle()
}
const marks = () => ({ muted: shown()?.muted, favorite: shown()?.favorite })
const pressBoth = async (on: boolean) => {
  await mute('side', on)
  await star(on)
}
const BOTH = { muted: ['side'], favorite: true }
const NEITHER = { muted: [] as string[], favorite: false }

for (const on of [true, false]) {
  const word = on ? 'mute and favourite' : 'unmute and unfavourite'
  const was = on ? NEITHER : BOTH
  const now = on ? BOTH : NEITHER

  test(`${word} pressed and done while the group reloads: the older answer does not undo them`, async () => {
    truth = { ...truth, ...was }
    await openThenAsk()
    await pressBoth(on)
    for (const one of clicks) one.lands()
    for (const one of clicks) await one.says()
    assert.deepEqual(marks(), now)
    await asks[0]!.answer()
    assert.deepEqual(marks(), now)
    assert.equal(asks.length, 1)
    truth = { ...truth, ...was }
    void reloadRoom()
    await settle()
    await asks[1]!.answer()
    assert.deepEqual(marks(), was)
  })

  test(`${word} pressed while the group reloads, the answer first: they stay, also once the server has them`, async () => {
    truth = { ...truth, ...was }
    await openThenAsk()
    await pressBoth(on)
    await asks[0]!.answer()
    assert.deepEqual(marks(), now)
    for (const one of clicks) await one.says()
    assert.deepEqual(marks(), now)
    assert.equal(asks.length, 1)
  })

  test(`${word} on their way when the group is asked for again: the answer read before them does not undo them`, async () => {
    truth = { ...truth, ...was }
    await arrive(false)
    asks = []
    holds = true
    await pressBoth(on)
    void reloadRoom()
    await settle()
    for (const one of clicks) await one.says()
    await asks[0]!.answer()
    assert.deepEqual(marks(), now)
    assert.equal(asks.length, 1)
  })

  for (const first of ['the answer', 'the refusal'] as const)
    test(`${word} refused while the group reloads, ${first} first: the page says what the server has`, async () => {
      truth = { ...truth, ...was }
      await openThenAsk()
      await pressBoth(on)
      if (first === 'the answer') await asks[0]!.answer()
      for (const one of clicks) await one.says(403)
      if (first === 'the refusal') await asks[0]!.answer()
      assert.deepEqual(marks(), was)
      assert.equal(asks.length, 1)
    })
}

test('a refused click whose change another device made meanwhile: the page keeps the answer', async () => {
  await arrive(false)
  asks = []
  holds = true
  await pressBoth(true)
  truth = { ...truth, ...BOTH }
  void reloadRoom()
  await settle()
  await asks[0]!.answer()
  for (const one of clicks) await one.says(403)
  assert.deepEqual(marks(), BOTH)
})

test('one refused mute leaves the other mute alone', async () => {
  await arrive(false)
  await mute('side', true)
  await mute('general', true)
  await clicks[1]!.says()
  await clicks[0]!.says(403)
  assert.deepEqual(shown()?.muted, ['general'])
})

test('muted, then unmuted before the first is done, while the group reloads: the last click stays', async () => {
  await openThenAsk()
  await mute('side', true)
  await mute('side', false)
  assert.deepEqual(clicks.map((one) => one.what), ['PUT side', 'DELETE side'])
  clicks[0]!.lands()
  await clicks[0]!.says()
  assert.deepEqual(shown()?.muted, [])
  await asks[0]!.answer()
  assert.deepEqual(shown()?.muted, [])
  await clicks[1]!.says(403)
  assert.deepEqual(shown()?.muted, ['side'])
})

test('a muted channel renamed or deleted while the click is on its way', async () => {
  await openThenAsk()
  await mute('side', true)
  await mute('general', true)
  truth = { ...truth, channels: [channel('general'), channel('aside', { uid: 'u-side' }), channel('talk', { kind: 'voice' })] }
  await tell({ what: 'channel_renamed', channel: 'side', name: 'aside' })
  assert.deepEqual([...shown()!.muted].sort(), ['aside', 'general'])
  await asks[0]!.answer()
  await asks[1]!.answer()
  assert.deepEqual([...shown()!.muted].sort(), ['aside', 'general'])
  await clicks[0]!.says(404)
  assert.deepEqual(shown()?.muted, ['general'])
  await tell({ what: 'unchannel', channel: 'general' })
  await tell({ what: 'channel', channel: channel('general', { uid: 'u-2' }) })
  await clicks[1]!.says()
  assert.deepEqual(shown()?.muted, [])
})

test('pressed, left and opened again while the click is on its way: the group still shows it', async () => {
  await arrive(false)
  await pressBoth(true)
  leaveRoom()
  asks = []
  await arrive(true)
  await asks[0]!.answer()
  assert.deepEqual(marks(), BOTH)
  for (const one of clicks) await one.says(403)
  assert.deepEqual(marks(), NEITHER)
})

test('starred in a list after the group was asked for on the press: the group opens starred, asked once', async () => {
  holds = true
  prefetchRoute(`/groups/${server}`)
  await settle()
  assert.equal(asks.length, 1)
  await star(true)
  await clicks[0]!.says()
  await arrive(true)
  await asks[0]!.answer()
  assert.equal(shown()?.favorite, true)
  assert.equal(asks.length, 1)
})

test('an older list lands while the star is on its way: the list has the star once the server has it', async () => {
  await arrive(false)
  await star(true)
  store.set(myServersAtom, [{ name: server, badge: 'clb', color: '#f2cc60', favorite: false }] as never)
  await clicks[0]!.says()
  assert.equal(store.get(myServersAtom)?.[0]?.favorite, true)
  assert.equal(asks.length, 1)
  store.set(myServersAtom, undefined)
})

for (const to of [null, 'bob', 'ann'] as const)
  for (const status of [204, 500])
    test(`ann signs out${to ? ` and ${to} signs in` : ''}, her clicks end with ${status} after that: they change nothing for ${to ?? 'a guest'}`, async () => {
      const bobs = { muted: ['general'], favorite: true }
      const seenNow = () => ({ ...truth, ...(to ? bobs : NEITHER) })
      await openThenAsk()
      await pressBoth(true)
      const late = [...clicks]
      seenBy = seenNow
      for (const who of to ? [null, to] : [null]) {
        account = who
        store.set(meAtom, who)
      }
      leaveRoom()
      enterRoom(server)
      await settle()
      const listed = [{ name: server, badge: 'clb', color: '#f2cc60', favorite: true }]
      store.set(groupsAtom, listed as never)
      await late[0]!.says(status)
      await asks[0]!.answer()
      assert.equal(shown(), null)
      await asks[1]!.answer()
      await late[1]!.says(status)
      assert.deepEqual(marks(), to ? bobs : NEITHER)
      assert.equal(store.get(groupsAtom)[0]?.favorite, true)
      assert.equal(asks.length, 2)
      store.set(groupsAtom, [])
    })

const pin = async (on: boolean) => {
  void setPinned(server, 'general', '2-0', on).catch(() => undefined)
  await settle()
}
const pinned = () => shown()?.pins.general
const pinTwice = async () => {
  await pin(true)
  await pin(false)
  assert.deepEqual(clicks.map((one) => one.what), ['POST 2-0', 'DELETE 2-0'])
}
const byBob = { what: 'pin', channel: 'general', id: '2-0' }
const WITH = { general: ['2-0', '1-0'] }

for (const order of [[0, 1], [1, 0]] as const)
  for (const when of ['before the first answer', 'between the answers'] as const)
    test(`pinned and unpinned, both refused, ${order[0] === 0 ? 'the first' : 'the second'} first, and bob pins it ${when}: his pin stays`, async () => {
      await arrive(false)
      await pinTwice()
      if (when === 'before the first answer') await happens(byBob, { pins: WITH })
      await clicks[order[0]]!.says(403)
      if (when === 'between the answers') await happens(byBob, { pins: WITH })
      await clicks[order[1]]!.says(403)
      assert.deepEqual(pinned(), ['2-0', '1-0'])
    })

test('pinned and unpinned, both refused, and the group read again meanwhile has the pin of bob: it stays', async () => {
  await openThenAsk()
  await pinTwice()
  truth = { ...truth, pins: WITH }
  void reloadRoom()
  await settle()
  await asks[1]!.answer()
  for (const one of clicks) await one.says(403)
  assert.deepEqual(pinned(), ['2-0', '1-0'])
})

test('a pin heard as done whose answer never comes, then an unpin that is refused: it stays pinned', async () => {
  await arrive(false)
  await pinTwice()
  clicks[0]!.lands()
  await tell(byBob)
  await clicks[1]!.says(403)
  await clicks[0]!.says(500)
  assert.deepEqual(pinned(), ['2-0', '1-0'])
})

test('pinned and unpinned, the group left and opened again, both refused: shown as the group has it', async () => {
  await arrive(false)
  await pinTwice()
  leaveRoom()
  asks = []
  await arrive(true)
  await asks[0]!.answer()
  for (const one of clicks) await one.says(403)
  assert.deepEqual(pinned(), ['1-0'])
})

test('pinned and unpinned in a channel that is renamed meanwhile, both refused: shown as before under its new name', async () => {
  await arrive(false)
  await pinTwice()
  truth = { ...truth, channels: truth.channels.map((c) => (c.name === 'general' ? { ...c, name: 'lobby' } : c)), pins: { lobby: ['1-0'] } }
  await tell({ what: 'channel_renamed', channel: 'general', name: 'lobby' })
  for (const one of clicks) await one.says(403)
  assert.deepEqual(shown()?.pins, { lobby: ['1-0'] })
})

for (const to of [null, 'bob', 'ann'] as const)
  for (const load of ['answers', 'fails first'] as const)
    test(`ann signs out${to ? ` and ${to} signs in` : ''} with her pin and unpin on their way, the group ${load}: ${to ?? 'the guest'} sees only what the group has`, async () => {
      await openThenAsk()
      await pinTwice()
      seenBy = () => ({ ...truth, pins: WITH })
      for (const who of to ? [null, to] : [null]) {
        account = who
        store.set(meAtom, who)
      }
      leaveRoom()
      enterRoom(server)
      await settle()
      if (load === 'fails first') {
        await asks[1]!.fail(503)
        await clicks[0]!.says(403)
        await pass(1_000)
      }
      await asks.at(-1)!.answer()
      assert.deepEqual(pinned(), ['2-0', '1-0'])
      for (const one of clicks) await one.says(403)
      await asks[0]!.answer()
      assert.deepEqual(pinned(), ['2-0', '1-0'])
    })

for (const to of [null, 'bob'] as const)
  test(`ann becomes ${to ?? 'a guest'} with her clicks on their way and the first load after that fails: the next one shows only ${to ?? 'the guest'}'s own`, async () => {
    const theirs = to ? { muted: ['general'], favorite: false } : NEITHER
    await openThenAsk()
    await pressBoth(true)
    seenBy = () => ({ ...truth, ...theirs })
    account = to
    store.set(meAtom, to)
    leaveRoom()
    enterRoom(server)
    await settle()
    await asks[1]!.fail(503)
    for (const one of clicks) await one.says()
    await asks[0]!.answer()
    assert.equal(shown(), null)
    await pass(1_000)
    await asks[2]!.answer()
    assert.deepEqual(marks(), theirs)
    assert.equal(asks.length, 3)
  })

test('a click refused because another tab signed in as someone else, and who it is cannot be asked: the click goes back', async () => {
  await openThenAsk()
  await pressBoth(true)
  store.set(viewerUnsureAtom, true)
  for (const one of clicks) await one.says(409)
  assert.deepEqual(marks(), NEITHER)
  store.set(viewerUnsureAtom, false)
  await settle()
  await asks[0]!.answer()
  assert.deepEqual(marks(), NEITHER)
})

const isGone = () => store.get(roomGoneAtom)
async function awayAndBack(more: Partial<Room> = {}) {
  await arrive(false)
  asks = []
  phase('closed')
  await settle()
  truth = { ...truth, ...more }
  holds = true
  link()
  await settle()
  assert.equal(asks.length, 1)
}

for (const [how, comes] of comesBack)
  test(`a group deleted while the link was away is shown as deleted once the link ${how}`, async () => {
    await arrive(false)
    asks = []
    holds = true
    await comes()
    assert.equal(isGone(), false)
    await asks[0]!.fail(404)
    assert.equal(isGone(), true)
    await pass(120_000)
    for (const [, again] of returns.slice(2)) await again()
    assert.equal(asks.length, 1)
  })

const noAnswers: [string, (ask: Ask) => Promise<void>][] = [
  ['a 500', (ask) => ask.fail(500)],
  ['a 503', (ask) => ask.fail(503)],
  ['a 502 page', (ask) => ask.say(new Response('<html></html>', { status: 502 }))],
  ['a 429', (ask) => ask.say(respond({ error: 'slow down', retry_after: 1 }, 429))],
  ['a cut connection', (ask) => ask.cut()],
  ['a page that is not an answer', (ask) => ask.say(new Response('<html></html>'))]
]
for (const [what, misses] of noAnswers) {
  test(`${what} after the link returns leaves the group open, and the next ask finds it deleted`, async () => {
    await awayAndBack()
    await misses(asks[0]!)
    assert.equal(isGone(), false)
    assert.deepEqual(names(), ['general', 'side', 'talk'])
    await pass(3_000)
    assert.equal(asks.length, 2)
    assert.equal(isGone(), false)
    await asks[1]!.fail(404)
    assert.equal(isGone(), true)
    await pass(120_000)
    assert.equal(asks.length, 2)
  })

  test(`${what} after the link returns leaves the group open, and the next ask brings what changed`, async () => {
    await awayAndBack({ about: 'new words' })
    await misses(asks[0]!)
    assert.equal(shown()?.about, 'old words')
    await pass(3_000)
    await asks[1]!.answer()
    assert.equal(shown()?.about, 'new words')
    assert.equal(isGone(), false)
    await pass(120_000)
    assert.equal(asks.length, 2)
  })
}

for (const [what, misses] of noAnswers)
  test(`${what} to the newer of two refreshes, then the older answer lands: asked once more, which brings what changed`, async () => {
    await awayAndBack()
    truth = { ...truth, about: 'new words', title: 'new title', public: false }
    await back()
    await misses(asks[1]!)
    await asks[0]!.answer()
    assert.equal(shown()?.about, 'old words')
    await pass(3_000)
    assert.equal(asks.length, 3)
    await asks[2]!.answer()
    assert.deepEqual([shown()?.about, shown()?.title, shown()?.public], ['new words', 'new title', false])
    await pass(120_000)
    assert.equal(asks.length, 3)
  })

test('the newer of two refreshes fails, then the older answer lands: the next ask finds the group deleted', async () => {
  await awayAndBack()
  await back()
  await asks[1]!.fail(503)
  await asks[0]!.answer()
  assert.equal(isGone(), false)
  await pass(3_000)
  assert.equal(asks.length, 3)
  await asks[2]!.fail(404)
  assert.equal(isGone(), true)
  await pass(120_000)
  assert.equal(asks.length, 3)
})

test('the newer of two refreshes fails, then the older 404 lands for a name used again: the next ask shows the new group', async () => {
  await awayAndBack()
  truth = { ...truth, about: 'another group', channels: [channel('general', { uid: 'u-other' })] }
  await back()
  await asks[1]!.fail(503)
  await asks[0]!.fail(404)
  await pass(3_000)
  assert.equal(asks.length, 3)
  await asks[2]!.answer()
  assert.equal(isGone(), false)
  assert.equal(shown()?.about, 'another group')
  await pass(120_000)
  assert.equal(asks.length, 3)
})

test('the newer of two refreshes fails, the older answer lands and every later ask fails: asked less and less often', async () => {
  await awayAndBack()
  await back()
  await asks[1]!.fail(503)
  await asks[0]!.answer()
  assert.equal(asks.length, 2)
  await pass(3_000)
  assert.equal(asks.length, 3)
  const gaps = await failFor(300_000)
  assert.ok(asks.length >= 8 && asks.length <= 18, `${asks.length} asks in five minutes`)
  assert.ok(gaps.at(-1)! > 20_000)
  assert.deepEqual(names(), ['general', 'side', 'talk'])
})

test('the newer of two refreshes is told to wait, then the older answer lands: the next ask waits that long', async () => {
  await awayAndBack()
  await back()
  await asks[1]!.say(respond({ error: 'slow down', retry_after: 30 }, 429))
  await asks[0]!.answer()
  await pass(29_000)
  assert.equal(asks.length, 2)
  await pass(5_000)
  assert.equal(asks.length, 3)
})

test('the middle of three refreshes fails and the oldest answers: the newest is waited for and no fourth is made', async () => {
  await awayAndBack()
  await back()
  truth = { ...truth, about: 'new words' }
  await back()
  await asks[1]!.fail(503)
  await asks[0]!.answer()
  await pass(8_000)
  assert.equal(asks.length, 3)
  await asks[2]!.answer()
  assert.equal(shown()?.about, 'new words')
  await pass(120_000)
  assert.equal(asks.length, 3)
})

test('no answer at all leaves the group open', async () => {
  await awayAndBack()
  await pass(300_000)
  assert.equal(isGone(), false)
  assert.deepEqual(names(), ['general', 'side', 'talk'])
  assert.ok(asks.length >= 8 && asks.length <= 18, `${asks.length} asks in five minutes`)
})

test('an open group whose every ask fails stays open and is asked for less and less often', async () => {
  await awayAndBack()
  const gaps = await failFor(300_000)
  assert.ok(asks.length >= 8 && asks.length <= 18, `${asks.length} asks in five minutes`)
  assert.ok(gaps.at(-1)! > 20_000)
  assert.equal(isGone(), false)
  assert.deepEqual(names(), ['general', 'side', 'talk'])
})

for (const [status, words] of [[401, 'not logged in'], [403, 'not yours to see'], [404, 'no such route'], [404, '']] as const)
  test(`a ${status} that says "${words}" does not call the open group deleted`, async () => {
    await awayAndBack()
    await asks[0]!.say(words ? respond({ error: words }, status) : new Response(null, { status }))
    assert.equal(isGone(), false)
    assert.deepEqual(names(), ['general', 'side', 'talk'])
  })

test('a group renamed while the link was away takes its new name and address', async () => {
  await awayAndBack({ title: 'new title', slug: `fresh${rooms}`, renamed_at: 7 })
  await asks[0]!.answer()
  assert.equal(isGone(), false)
  assert.equal(shown()?.title, 'new title')
  assert.equal(groupPath(server), `/groups/fresh${rooms}`)
})

const out = (was: Room): Partial<Room> => ({ mine: false, members: 2, roster: was.roster!.filter((m) => m.name !== 'ann') })
const awayChanges: [string, (was: Room) => Partial<Room>][] = [
  ['turned private, the reader outside', (was) => ({ ...out(was), public: false, roster: null, holders: null, pins: {} })],
  ['turned private, the reader inside', () => ({ public: false })],
  ['the reader kicked or banned from an open group', out],
  ['the reader kicked or banned from a private group', (was) => ({ ...out(was), public: false, roster: null, holders: null, pins: {} })]
]
for (const [what, next] of awayChanges)
  test(`${what} while the link was away: the page is as a fresh one`, async () => {
    await awayAndBack(next(truth))
    await asks[0]!.answer()
    assert.equal(isGone(), false)
    assert.deepEqual(plain(shown()), plain(truth))
  })

test('a group left before its 404 lands does not close the next one', async () => {
  await awayAndBack()
  const old = asks[0]!
  server = `club${++rooms}`
  truth = fullRoom(server)
  asks = []
  await arrive(false)
  await old.fail(404)
  assert.equal(isGone(), false)
  assert.equal(shown()?.name, server)
})

test('a group left before its 404 lands says nothing', async () => {
  await awayAndBack()
  leaveRoom()
  await asks[0]!.fail(404)
  assert.equal(isGone(), false)
  assert.equal(store.get(roomErrorAtom), '')
})

test('a group left and opened again before the old 404 lands follows only its own answer', async () => {
  await awayAndBack()
  leaveRoom()
  enterRoom(server)
  await settle()
  await asks[0]!.fail(404)
  assert.equal(isGone(), false)
  await asks[1]!.answer()
  assert.equal(isGone(), false)
  assert.deepEqual(names(), ['general', 'side', 'talk'])
})

test('an older answer that lands after the 404 does not open the group again', async () => {
  await openThenAsk()
  void reloadRoom()
  await settle()
  await asks[1]!.fail(404)
  assert.equal(isGone(), true)
  await asks[0]!.answer()
  assert.equal(isGone(), true)
})

test('an older 404 that lands after a newer answer does not close the group', async () => {
  await openThenAsk()
  void reloadRoom()
  await settle()
  await asks[1]!.answer()
  await asks[0]!.fail(404)
  assert.equal(isGone(), false)
})

for (const told of ['the link was away', 'the page watched'] as const)
  test(`deleted while ${told}, then its name is used again: the page shows the new group after the link returns`, async () => {
    if (told === 'the link was away') {
      await awayAndBack()
      await asks[0]!.fail(404)
    } else {
      await arrive(false)
      asks = [{} as Ask]
      holds = true
      await tell({ what: 'deleted' })
    }
    assert.equal(isGone(), true)
    truth = { ...truth, about: 'another group', channels: [channel('general', { uid: 'u-other' })] }
    lines = { general: [lineOf(9, 'another line')] }
    await back()
    assert.equal(isGone(), true)
    await asks[1]!.answer()
    assert.equal(isGone(), false)
    assert.equal(shown()?.about, 'another group')
    assert.deepEqual(names(), ['general'])
    assert.deepEqual(texts(), ['another line'])
  })

test('a kept copy of the deleted group that answers later does not open it again', async () => {
  await awayAndBack()
  await asks[0]!.fail(404)
  await back()
  await asks[1]!.answer()
  assert.equal(isGone(), true)
})

test('deleted while an open group reloads: the answer read before it does not bring the group back', async () => {
  await openThenAsk()
  await tell({ what: 'deleted' })
  await asks[0]!.answer()
  assert.equal(isGone(), true)
})

for (const [from, to] of [['ann', null], [null, 'bob'], ['ann', 'bob']] as const) {
  const was = from ?? 'a guest'
  const now = to ?? 'a guest'
  const begin = async () => {
    seenBy = mineOf
    account = from
    store.set(meAtom, from)
    await awayAndBack()
  }
  const turnOver = async () => {
    account = to
    store.set(meAtom, to)
    leaveRoom()
    enterRoom(server)
    await settle()
  }
  const watched = () => {
    const seen: string[] = []
    const off = store.sub(roomAtom, () => seen.push(shown()?.about ?? ''))
    return { seen, off }
  }

  test(`${was} becomes ${now} while the refresh runs: its 404 and its answer are dropped`, async () => {
    for (const reply of ['fail', 'answer'] as const) {
      await begin()
      const { seen, off } = watched()
      await turnOver()
      await (reply === 'fail' ? asks[0]!.fail(404) : asks[0]!.answer())
      assert.equal(isGone(), false)
      await asks[1]!.answer()
      off()
      assert.equal(isGone(), false)
      assert.equal(seen.includes(`for ${was}`), false)
      assert.equal(shown()?.about, `for ${now}`)
      assert.equal(asks.length, 2)
      leaveRoom()
    }
  })

  test(`${was} becomes ${now} while a failed refresh waits its turn: asked once, for ${now}`, async () => {
    await begin()
    await asks[0]!.fail(503)
    const { seen, off } = watched()
    await turnOver()
    await pass(8_000)
    assert.deepEqual(asks.map((ask) => ask.who), [from, to])
    await asks[1]!.answer()
    off()
    assert.equal(seen.includes(`for ${was}`), false)
    assert.equal(shown()?.about, `for ${now}`)
  })

  test(`${was} becomes ${now} while a second refresh runs and the new ask fails: nobody sees the other's answer`, async () => {
    await begin()
    await asks[0]!.fail(503)
    await pass(3_000)
    assert.equal(asks.length, 2)
    const { seen, off } = watched()
    await turnOver()
    await asks[2]!.fail(503)
    await asks[1]!.answer()
    assert.equal(shown(), null)
    await pass(3_000)
    await asks[3]!.answer()
    off()
    assert.equal(seen.includes(`for ${was}`), false)
    assert.equal(shown()?.about, `for ${now}`)
  })
}

test('who is reading becomes unsure while a failed refresh waits: nothing is asked until it is sure', async () => {
  await awayAndBack()
  await asks[0]!.fail(503)
  store.set(viewerUnsureAtom, true)
  await pass(60_000)
  assert.equal(asks.length, 1)
  store.set(viewerUnsureAtom, false)
  await pass(100)
  assert.equal(asks.length, 2)
  await asks[1]!.answer()
  assert.deepEqual(names(), ['general', 'side', 'talk'])
})

const SLOW_MS = 10_000
async function hangs(first: 'the first load' | 'a refresh') {
  await (first === 'the first load' ? arrive(true) : openThenAsk())
  truth = { ...truth, about: 'newer words' }
  return asks[0]!
}
for (const first of ['the first load', 'a refresh'] as const) {
  test(`${first} never gets an answer: asked again, and the group shows`, async () => {
    await hangs(first)
    await pass(SLOW_MS + 1_000)
    assert.equal(asks.length, 2)
    await asks[1]!.answer()
    assert.equal(shown()?.about, 'newer words')
    assert.deepEqual(texts(), ['line one'])
    await pass(120_000)
    assert.equal(asks.length, 2)
  })

  test(`${first} answers late, after the second ask went out: it shows and nothing more is asked`, async () => {
    const old = await hangs(first)
    await pass(SLOW_MS + 1_000)
    await tell({ what: 'joined', who: 'dan', avatar: null, joined: 9, members: 4 })
    await old.answer()
    assert.deepEqual([shown()?.about, people()?.includes('dan')], ['old words', true])
    await pass(120_000)
    assert.equal(asks.length, 2)
    await asks[1]!.answer()
    assert.equal(shown()?.about, 'newer words')
  })

  test(`${first} answers after a newer one: it is dropped`, async () => {
    const old = await hangs(first)
    await pass(SLOW_MS + 1_000)
    await asks[1]!.answer()
    await old.answer()
    assert.equal(shown()?.about, 'newer words')
    assert.equal(asks.length, 2)
  })

  test(`${first} never gets an answer and the second ask fails: asked less and less often`, async () => {
    await hangs(first)
    await pass(SLOW_MS + 1_000)
    await asks[1]!.fail(503)
    await failFor(300_000)
    assert.ok(asks.length >= 8 && asks.length <= 18, `${asks.length} asks in five minutes`)
  })

  test(`${first} never gets an answer and the reader leaves: nothing more is asked`, async () => {
    await hangs(first)
    await pass(SLOW_MS / 2)
    leaveRoom()
    await pass(120_000)
    assert.equal(asks.length, 1)
  })

  test(`${first} never gets an answer in a hidden page: asked again only when it is looked at`, async () => {
    await hangs(first)
    page.visibilityState = 'hidden'
    await pass(120_000)
    assert.equal(asks.length, 1)
    page.visibilityState = 'visible'
    page.dispatchEvent(new Event('visibilitychange'))
    await pass(3_000)
    assert.equal(asks.length, 2)
  })

  for (const [from, to] of [['ann', null], ['ann', 'bob']] as const)
    for (const how of ['answers', 'fails'] as const)
      test(`${from} becomes ${to ?? 'a guest'} after ${first} hung, and the new ask ${how}: nobody sees the other's answer`, async () => {
        seenBy = mineOf
        await hangs(first)
        await pass(SLOW_MS + 1_000)
        const before = [...asks]
        account = to
        store.set(meAtom, to)
        const seen: string[] = []
        const off = store.sub(roomAtom, () => seen.push(shown()?.about ?? ''))
        leaveRoom()
        enterRoom(server)
        await settle()
        const next = asks.at(-1)!
        if (how === 'answers') await next.answer()
        else await next.fail(503)
        for (const ask of before) await ask.answer()
        off()
        assert.deepEqual(asks.map((ask) => ask.who), ['ann', 'ann', to])
        assert.equal(seen.includes('for ann'), false)
        assert.equal(shown()?.about, how === 'answers' ? `for ${to ?? 'a guest'}` : undefined)
      })
}

test('the link comes back after the first load hung, then its answer lands late: one newer answer stays', async () => {
  const old = await hangs('the first load')
  await pass(SLOW_MS + 20)
  await back()
  await pass(3_000)
  assert.equal(asks.length, 2)
  await old.answer()
  assert.equal(shown()?.about, 'old words')
  await asks[1]!.fail(503)
  await pass(3_000)
  assert.equal(asks.length, 3)
  await asks[2]!.answer()
  assert.equal(shown()?.about, 'newer words')
  await pass(120_000)
  assert.equal(asks.length, 3)
})

test('who is reading becomes unsure after the first load hung: its late answer is not shown', async () => {
  const old = await hangs('the first load')
  await pass(SLOW_MS + 1_000)
  store.set(viewerUnsureAtom, true)
  await old.answer()
  assert.equal(shown(), null)
  store.set(viewerUnsureAtom, false)
  await asks[1]!.answer()
  assert.equal(shown()?.about, 'newer words')
})

const uids = () => Object.fromEntries((shown()?.channels ?? []).map((c) => [c.name, c.uid]))
const spots = () => Object.fromEntries(truth.channels.map((c) => [c.name, c.uid]))
const lineIn = (name: string, text: string) => (lines = { ...lines, [name]: [lineOf(Object.keys(lines).length + 1, text)] })
const sees = (name: string) => {
  chat().showChannel(name)
  return texts()
}
const moves = (from: string, to: string) => {
  const uid = spots()[from]
  truth = { ...truth, channels: truth.channels.map((c) => (c.name === from ? { ...c, name: to } : c)) }
  lines = Object.fromEntries(Object.entries(lines).map(([name, said]) => [name === from ? to : name, said]))
  return { what: 'channel_renamed', channel: from, name: to, uid }
}
const makes = (name: string, more: Frame = {}) => {
  const one = channel(name, { uid: `u-new-${name}`, ...more })
  truth = { ...truth, channels: [...truth.channels, one] }
  return { what: 'channel', channel: one }
}
const removes = (name: string) => {
  const uid = spots()[name]
  truth = { ...truth, channels: truth.channels.filter((c) => c.name !== name) }
  lines = Object.fromEntries(Object.entries(lines).filter(([at]) => at !== name))
  return { what: 'unchannel', channel: name, uid }
}
const old = (change: Frame) => ({ ...change, uid: undefined })

async function renames(from: string, to: string) {
  await arrive(false)
  void editChannel(server, from, { name: to, about: 'mine' })
  await settle()
  const change = moves(from, to)
  truth.channels = truth.channels.map((c) => (c.name === to ? { ...c, about: 'mine' } : c))
  return { change, answer: () => edits[0]!(channel(to, { uid: change.uid, about: 'mine' })) }
}

for (const [api, sent] of [['', (change: Frame) => change], [', from an api that names no uid', old]] as const) {
  test(`a new channel takes the old name before my rename is answered: both stay${api}`, async () => {
    lineIn('side', 'said on the side')
    const { change, answer } = await renames('side', 'calm')
    await tell(sent(change))
    await tell(makes('side'))
    lineIn('side', 'said in the new one')
    await answer()
    assert.deepEqual(uids(), spots())
    assert.deepEqual(sees('calm'), ['said on the side'])
  })

  test(`another channel takes the old name before my rename is answered: both stay${api}`, async () => {
    truth.channels = [...truth.channels, channel('plans')]
    const { change, answer } = await renames('side', 'calm')
    await tell(sent(change))
    await tell(sent(moves('plans', 'side')))
    await answer()
    assert.deepEqual(uids(), spots())
  })

  test(`a new channel takes the new name before my rename is answered: it keeps its own about${api}`, async () => {
    const { change, answer } = await renames('side', 'calm')
    await tell(sent(change))
    await tell(sent(moves('calm', 'quiet')))
    await tell(makes('calm', { about: 'theirs' }))
    await answer()
    assert.deepEqual(uids(), spots())
    assert.equal(shown()?.channels.find((c) => c.name === 'calm')?.about, 'theirs')
  })

  test(`my rename answered before it is heard shows at once, and hearing it changes nothing${api}`, async () => {
    const { change, answer } = await renames('side', 'calm')
    await answer()
    assert.deepEqual(uids(), spots())
    assert.equal(shown()?.channels.find((c) => c.name === 'calm')?.about, 'mine')
    const before = asks.length
    await tell(sent(change))
    assert.deepEqual(uids(), spots())
    assert.equal(asks.length, before)
  })
}

test('a group opened while a channel is deleted and another takes its name lists that one', async () => {
  truth.channels = [...truth.channels, channel('plans')]
  const gone = removes('side')
  const moved = moves('plans', 'side')
  await arrive(true)
  await tell(gone)
  holds = false
  await asks[0]!.answer()
  await tell(moved)
  assert.deepEqual(uids(), spots())
})

test('a rename of a channel the list does not have reads the group again', async () => {
  await arrive(false)
  makes('plans')
  await tell(moves('plans', 'calm'))
  assert.deepEqual(uids(), spots())
})

test('a delete heard after the group was read with a new channel under that name leaves the new one', async () => {
  const gone = removes('side')
  makes('side')
  lineIn('side', 'said in the new one')
  await arrive(false)
  await tell(gone)
  assert.deepEqual(uids(), spots())
  assert.deepEqual(sees('side'), ['said in the new one'])
})

test('two renames heard after the group and its lines were read leave every channel its own name and lines', async () => {
  truth.channels = [...truth.channels, channel('plans')]
  lineIn('side', 'said on the side')
  lineIn('plans', 'said in plans')
  const late = [moves('side', 'calm'), moves('plans', 'side')]
  await arrive(false)
  for (const change of late) await tell(change)
  assert.deepEqual(uids(), spots())
  assert.deepEqual(sees('calm'), ['said on the side'])
  assert.deepEqual(sees('side'), ['said in plans'])
})

test('my rename is undone before it is answered: the channel keeps the name it has now', async () => {
  const { change, answer } = await renames('side', 'calm')
  await tell(change)
  await tell(moves('calm', 'side'))
  await answer()
  assert.deepEqual(uids(), spots())
})

test('my rename is answered after the connection dropped and the group was read again with a new channel under the old name: both stay', async () => {
  const { answer } = await renames('side', 'calm')
  makes('side')
  await reloadRoom()
  await settle()
  await answer()
  assert.deepEqual(uids(), spots())
})

const swaps = {
  delete: () => removes('side'),
  rename: () => moves('side', 'calm')
}

for (const [what, frees] of Object.entries(swaps)) {
  const readable = () => {
    lineIn('side', 'said in the old one')
    const freed = frees()
    const made = makes('side')
    lineIn('side', 'said in the new one')
    return { freed, made }
  }

  test(`a new channel heard before the ${what} that freed its name stays in the list with its own lines`, async () => {
    lineIn('side', 'said in the old one')
    await arrive(false)
    chat().showChannel('side')
    const { freed, made } = readable()
    await tell(made)
    await tell(freed)
    assert.deepEqual(uids(), spots())
    assert.ok(!sees('side').includes('said in the old one'))
    if (what === 'rename') assert.deepEqual(sees('calm'), ['said in the old one'])
  })

  for (const [when, begin] of [['the first answer is', () => arrive(true)], ['a later answer is', openThenAsk]] as const)
    for (const read of ['before', 'after'] as const)
      for (const lands of ['between them', 'after both'] as const)
        test(`a new channel heard before the ${what} that freed its name while ${when} on its way, read ${read} them, landing ${lands}: it stays`, async () => {
          lineIn('side', 'said in the old one')
          const was = [truth, lines] as const
          const { freed, made } = readable()
          const now = [truth, lines] as const
          if (read === 'before' || when === 'a later answer is') [truth, lines] = was
          if (when === 'a later answer is') {
            await arrive(false)
            asks = []
            holds = true
            if (read === 'after') [truth, lines] = now
            void reloadRoom()
            await settle()
          } else await begin()
          ;[truth, lines] = now
          holds = false
          await tell(made)
          if (lands === 'between them') await asks[0]!.answer()
          await tell(freed)
          if (lands === 'after both') await asks[0]!.answer()
          await settle()
          assert.deepEqual(uids(), spots())
          assert.ok(!sees('side').includes('said in the old one'))
        })

  test(`a mute on its way when a new channel is heard before the ${what} that freed its name does not reach the new one`, async () => {
    await arrive(false)
    void setChannelMuted(server, 'side', true)
    await settle()
    const { freed, made } = readable()
    await tell(made)
    await tell(freed)
    await clicks[0]!.says()
    assert.deepEqual(uids(), spots())
    assert.deepEqual(shown()?.muted, what === 'rename' ? ['calm'] : [])
  })

  test(`a mute on its way when the group is read again after the ${what} and the new channel does not reach the new one`, async () => {
    await arrive(false)
    void setChannelMuted(server, 'side', true)
    await settle()
    const { freed } = readable()
    await reloadRoom()
    await settle()
    assert.deepEqual(shown()?.muted, what === 'rename' ? ['calm'] : [])
    await tell(freed)
    await clicks[0]!.says()
    assert.deepEqual(uids(), spots())
    assert.deepEqual(shown()?.muted, what === 'rename' ? ['calm'] : [])
  })

  test(`a mute of the new channel stays with it when the ${what} that freed its name is heard late`, async () => {
    const { freed } = readable()
    await arrive(false)
    holds = true
    void setChannelMuted(server, 'side', true)
    await settle()
    await tell(freed)
    clicks[0]!.lands()
    await clicks[0]!.says()
    assert.deepEqual(shown()?.muted, ['side'])
  })

  test(`a ${what} that names no uid goes by the name, as before`, async () => {
    await arrive(false)
    const { freed, made } = readable()
    await tell(made)
    await tell(old(freed))
    assert.deepEqual(names(), what === 'rename' ? ['general', 'calm', 'talk'] : ['general', 'talk'])
  })
}

test('a new channel deleted before the delete that freed its name is heard does not come back', async () => {
  await arrive(false)
  const freed = removes('side')
  const made = makes('side')
  await tell(made)
  await tell(removes('side'))
  await tell(freed)
  assert.deepEqual(uids(), spots())
})

test('someone looking at a renamed channel follows it when a new one took its name first', async () => {
  lineIn('side', 'said in the old one')
  await arrive(false)
  chat().showChannel('side')
  const freed = moves('side', 'calm')
  await tell(makes('side'))
  await tell(freed)
  assert.deepEqual(store.get(channelRenamesAtom)?.renames, [{ from: 'side', to: 'calm' }])
  assert.deepEqual(texts(), ['said in the old one'])
})

for (const [what, frees, at] of [['deleted', () => removes('talk'), 'talk'], ['renamed', () => moves('talk', 'calm'), 'calm']] as const)
  test(`the call window's group is the page's when a voice channel is ${what} after a new one is heard, and a call follows its own`, async () => {
    await arrive(false)
    store.set(voiceCallAtom, { ...IDLE, phase: 'connected', server, channel: 'talk', channelUid: 'u-talk' })
    await settle()
    const freed = frees()
    await tell(makes('talk', { kind: 'voice' }))
    await tell(freed)
    assert.deepEqual(uids(), spots())
    assert.deepEqual(store.get(callRoomAtom)?.channels?.map((c) => c.uid), shown()?.channels.map((c) => c.uid))
    assert.equal(store.get(voiceCallAtom).channel, at)
    store.set(voiceCallAtom, IDLE)
  })

const away = async (missed: () => unknown) => {
  port.onmessage?.({ data: { kind: 'phase', phase: 'closed' } })
  await settle()
  missed()
  link()
  await settle(3_000)
}
const nameNow = (name: string) => channelAfter(name, store.get(channelRenamesAtom)?.renames ?? [])
const threeText = () => {
  truth.channels = [...truth.channels, channel('plans')]
  lineIn('side', 'said on the side')
  lineIn('plans', 'said in plans')
}
const swap = () => [moves('side', 'spare'), moves('plans', 'side'), moves('spare', 'plans')]
const missedMoves = {
  'one rename': { all: () => [moves('side', 'calm')], side: 'calm', plans: 'plans' },
  'three in a row': { all: () => [moves('side', 'a'), moves('a', 'b'), moves('b', 'calm')], side: 'calm', plans: 'plans' },
  'two channels renamed': { all: () => [moves('side', 'calm'), moves('plans', 'quiet')], side: 'calm', plans: 'quiet' },
  'a swap': { all: swap, side: 'plans', plans: 'side' },
  'three names passed round': {
    all: () => [moves('general', 'spare'), moves('plans', 'general'), moves('side', 'plans'), moves('spare', 'side')],
    side: 'plans',
    plans: 'general'
  },
  'the old name taken by another channel': { all: () => [moves('side', 'calm'), moves('plans', 'side')], side: 'calm', plans: 'side' },
  'the old name taken by a new channel': { all: () => [moves('side', 'calm'), makes('side'), lineIn('side', 'said in the new one')], side: 'calm', plans: 'plans' },
  'the name of a deleted channel taken': { all: () => [removes('plans'), moves('side', 'plans')], side: 'plans', plans: 'plans' }
}

for (const [what, { all, side, plans }] of Object.entries(missedMoves)) {
  test(`${what} while the link is away: whoever is in the channel stays in it, with its lines`, async () => {
    threeText()
    await arrive(false)
    chat().showChannel('side')
    chat().setDraft('half written')
    await away(all)
    assert.deepEqual(uids(), spots())
    assert.equal(nameNow('side'), side)
    assert.equal(store.get(chat().channelAtom), side)
    assert.deepEqual(texts(), ['said on the side'])
    assert.equal(store.get(chat().draftAtom), 'half written')
    assert.equal(nameNow('plans'), plans)
    if (what !== 'the name of a deleted channel taken') assert.deepEqual(sees(plans), ['said in plans'])
    for (const name of names()!) if (name !== 'talk') assert.deepEqual(sees(name), (lines[name] ?? []).map((line) => line.text), name)
  })

  test(`${what} missed and then heard after all changes nothing more`, async () => {
    threeText()
    await arrive(false)
    chat().showChannel('side')
    let late: Frame[] = []
    await away(() => (late = all().filter((change): change is ReturnType<typeof moves> => typeof change === 'object' && 'what' in change)))
    const told = store.get(channelRenamesAtom)
    for (const change of late) await tell(change)
    assert.deepEqual(uids(), spots())
    assert.deepEqual(store.get(channelRenamesAtom), told)
    assert.equal(store.get(chat().channelAtom), side)
    assert.deepEqual(texts(), ['said on the side'])
  })
}

for (const cut of [1, 2])
  test(`a swap whose first ${cut} renames were missed and the rest heard ends in the right channel`, async () => {
    for (const from of ['side', 'plans'] as const) {
      truth = fullRoom(server)
      threeText()
      await arrive(false)
      chat().showChannel(from)
      let late: Frame[] = []
      port.onmessage?.({ data: { kind: 'phase', phase: 'closed' } })
      holds = true
      asks = []
      late = swap().slice(cut)
      link()
      await settle()
      for (const change of late) await tell(change)
      holds = false
      for (const ask of asks) await ask.answer()
      await settle(3_000)
      assert.deepEqual(uids(), spots())
      assert.equal(nameNow(from), from === 'side' ? 'plans' : 'side')
      assert.equal(store.get(chat().channelAtom), from === 'side' ? 'plans' : 'side')
      assert.deepEqual(texts(), [from === 'side' ? 'said on the side' : 'said in plans'])
      leaveRoom()
      await settle(500)
      server = `club${++rooms}`
    }
  })

test('a channel deleted and made again while the link is away is not the same channel', async () => {
  threeText()
  await arrive(false)
  chat().showChannel('side')
  await away(() => {
    removes('side')
    makes('side')
    lineIn('side', 'said in the new one')
  })
  assert.equal(store.get(channelRenamesAtom), null)
  assert.deepEqual(texts(), ['said in the new one'])
})

test('a channel renamed and then hidden while the link is away is neither shown nor named', async () => {
  threeText()
  await arrive(false)
  chat().showChannel('side')
  await away(() => {
    moves('side', 'secret')
    removes('secret')
  })
  assert.equal(store.get(channelRenamesAtom), null)
  assert.deepEqual(names(), ['general', 'talk', 'plans'])
  assert.equal(store.get(chat().channelAtom), 'side')
  assert.ok(!JSON.stringify([shown(), store.get(channelRenamesAtom)]).includes('secret'))
})

test('whoever was in a deleted channel whose name was taken sees only the lines of the one that took it', async () => {
  threeText()
  await arrive(false)
  chat().showChannel('plans')
  await away(missedMoves['the name of a deleted channel taken'].all)
  assert.equal(nameNow('plans'), 'plans')
  assert.equal(store.get(chat().channelAtom), 'plans')
  assert.deepEqual(texts(), ['said on the side'])
})

test('a missed rename asks for the group once and for its lines again', async () => {
  threeText()
  await arrive(false)
  chat().showChannel('side')
  asks = []
  await away(swap)
  assert.equal(asks.length, 1)
})

test('a missed rename seen by one account tells the next account nothing', async () => {
  for (const next of ['bob', null]) {
    threeText()
    await arrive(false)
    chat().showChannel('side')
    holds = true
    asks = []
    await away(() => moves('side', 'calm'))
    account = next
    store.set(meAtom, next)
    leaveRoom()
    holds = false
    enterRoom(server)
    await settle()
    for (const ask of asks) await ask.answer()
    await settle(3_000)
    assert.equal(store.get(channelRenamesAtom), null)
    assert.deepEqual(uids(), spots())
    leaveRoom()
    await settle(500)
    account = 'ann'
    store.set(meAtom, 'ann')
    server = `club${++rooms}`
    truth = fullRoom(server)
  }
})

test('the group cannot be read after the link returns: the rename is followed once it can', async () => {
  threeText()
  await arrive(false)
  chat().showChannel('side')
  holds = true
  asks = []
  await away(() => moves('side', 'calm'))
  await asks[0]!.fail(503)
  assert.equal(store.get(channelRenamesAtom), null)
  holds = false
  await settle(60_000)
  assert.equal(nameNow('side'), 'calm')
  assert.deepEqual(texts(), ['said on the side'])
})

test('a mute on its way when a rename is missed stays with its channel, not with the one that took the name', async () => {
  threeText()
  await arrive(false)
  void setChannelMuted(server, 'side', true)
  await settle()
  await away(() => {
    moves('side', 'calm')
    moves('plans', 'side')
  })
  assert.deepEqual(shown()?.muted, ['calm'])
  await clicks[0]!.says()
  assert.deepEqual(shown()?.muted, ['calm'])
})

test('a call follows its own channel through a missed swap', async () => {
  truth.channels = [...truth.channels, channel('den', { kind: 'voice' })]
  await arrive(false)
  store.set(voiceCallAtom, { ...IDLE, phase: 'connected', server, channel: 'talk' })
  await settle()
  await away(() => {
    moves('talk', 'spare')
    moves('den', 'talk')
    moves('spare', 'den')
  })
  assert.equal(store.get(voiceCallAtom).channel, 'den')
  assert.equal(nameNow('talk'), 'den')
  store.set(voiceCallAtom, IDLE)
})

for (const [edit, own] of [[{ name: 'calm' }, 'told'], [{ name: 'calm', about: 'mine' }, 'told'], [{ about: 'mine' }, 'told'], [{ about: 'mine' }, 'not told yet']] as const)
  test(`my answer to ${Object.keys(edit).join(' and ')} of a channel, ${own}, and somebody else's words in between`, async () => {
    await arrive(false)
    void editChannel(server, 'side', edit)
    await settle()
    const uid = spots().side
    const name = 'name' in edit ? edit.name : 'side'
    if ('name' in edit) await tell(moves('side', name))
    if ('about' in edit && own === 'told') await tell({ what: 'channel_about', channel: name, about: 'mine' })
    await tell({ what: 'channel_about', channel: name, about: 'theirs' })
    await edits[0]!(channel(name, { uid, about: 'about' in edit ? 'mine' : 'older' }))
    assert.equal(shown()?.channels.find((c) => c.name === name)?.about, own === 'told' ? 'theirs' : 'mine')
  })

const counts = (more: Partial<Room> = {}) => Object.assign(truth, { save_seq: 40, channels: truth.channels.map((one) => ({ ...one, save_seq: 10 })), ...more })
const seenOfSide = () => {
  const side = shown()!.channels.find(({ uid }) => uid === 'u-side') as Parameters<typeof seenOf>[0] & { name: string }
  return [side.name, seenOf(side, 'name')]
}
const about = () => [shown()!.about, seenOf(shown() as never, 'about')]

const aboutOfSide = () => {
  const side = shown()!.channels.find(({ uid }) => uid === 'u-side') as Parameters<typeof seenOf>[0] & { about: string }
  return [side.about, seenOf(side, 'about'), seenOf(side, 'name')]
}
const words = (about: string, seq: number) => ({ what: 'channel_about', channel: 'side', about, uid: 'u-side', seq }) as const

test("two abouts of a channel arrive in the wrong order: the newer words stay, and its name's count does not move", async () => {
  counts()
  await arrive(false)
  await tell(words('newer', 12))
  await tell(words('older', 11))
  assert.deepEqual(aboutOfSide(), ['newer', 12, 10])
})

test('my about is answered after a newer one was heard: the newer words stay', async () => {
  counts()
  await arrive(false)
  void editChannel(server, 'side', { about: 'mine', uid: 'u-side' })
  await settle()
  await tell(words('theirs', 12))
  await edits[0]!(channel('side', { uid: 'u-side', about: 'mine', save_seq: 11 }))
  assert.deepEqual(aboutOfSide().slice(0, 2), ['theirs', 12])
})

test('my about is answered with the old name after a rename was heard: the words come with their count', async () => {
  counts()
  await arrive(false)
  void editChannel(server, 'side', { about: 'mine', uid: 'u-side' })
  await settle()
  await tell({ what: 'channel_renamed', channel: 'side', name: 'new', uid: 'u-side', seq: 12 })
  await edits[0]!(channel('side', { uid: 'u-side', about: 'mine', save_seq: 11 }))
  assert.deepEqual(aboutOfSide(), ['mine', 11, 12])
})

test("news of a channel's about with its old name comes after its rename: the words come with their count", async () => {
  counts()
  await arrive(false)
  await tell({ what: 'channel_renamed', channel: 'side', name: 'new', uid: 'u-side', seq: 12 })
  await tell(words('theirs', 11))
  assert.deepEqual(aboutOfSide(), ['theirs', 11, 12])
})

test('two renames of a channel arrive in the wrong order: the newer name stays, and nothing newer than it was seen', async () => {
  counts()
  await arrive(false)
  holds = true
  truth = { ...truth, channels: truth.channels.map((one) => (one.uid === 'u-side' ? { ...one, save_seq: 12 } : one)) }
  await tell({ what: 'channel_renamed', channel: 'tunes', name: 'side', uid: 'u-side', seq: 12 })
  await tell({ what: 'channel_renamed', channel: 'side', name: 'tunes', uid: 'u-side', seq: 11 })
  assert.deepEqual(seenOfSide(), ['side', 12])
})

test('a rename that cannot be shown yet is not said to be seen', async () => {
  counts()
  await arrive(false)
  holds = true
  await tell({ what: 'channel_renamed', channel: 'tunes', name: 'songs', uid: 'u-side', seq: 12 })
  assert.deepEqual(seenOfSide(), ['side', 10])
  await tell({ what: 'channel_renamed', channel: 'side', name: 'tunes', uid: 'u-side', seq: 11 })
  assert.deepEqual(seenOfSide(), ['tunes', 11])
})

test('my rename is answered after a newer one was heard: the newer name stays', async () => {
  counts()
  await arrive(false)
  holds = true
  void editChannel(server, 'side', { name: 'mine', uid: 'u-side' }, true)
  await settle()
  await tell({ what: 'channel_renamed', channel: 'mine', name: 'side', uid: 'u-side', seq: 12 })
  await edits[0]!({ ...channel('mine', { uid: 'u-side' }), save_seq: 11 })
  assert.deepEqual(seenOfSide(), ['side', 12])
})

for (const [when, news] of Object.entries({ 'before a newer one was heard': [], 'after a newer one was heard': [{ what: 'about', about: 'theirs', seq: 51 }] }))
  test(`a save is answered ${when}: the newest value shows with its own number, and its own late news changes nothing`, async () => {
    counts()
    await arrive(false)
    let answer: (done: { about: string; seq?: number }) => void = () => undefined
    const saving = savedInRoom(server, new Promise<{ about: string; seq?: number }>((done) => (answer = done)), () => false, (done) => ({ what: 'about', ...done }))
    for (const one of news) await tell(one)
    answer({ about: 'mine', seq: 50 })
    await saving
    const want = news.length ? ['theirs', 51] : ['mine', 50]
    assert.deepEqual(about(), want)
    await tell({ what: 'about', about: 'mine', seq: 50 })
    assert.deepEqual(about(), want)
  })

test('a room read before my save was stored lands after its answer: my save still shows', async () => {
  counts()
  await openThenAsk()
  await savedInRoom(server, Promise.resolve({ about: 'mine', seq: 50 }), () => false, (done) => ({ what: 'about', ...done }))
  await asks[0]!.answer()
  assert.deepEqual(about(), ['mine', 50])
})

for (const [what, answer] of [
  ["a channel's about was stored", { about: 'mine', save_seq: 50 }],
  ["a channel's about was left for somebody else's", { about: 'theirs', save_seq: 50, left: ['about'] }]
] as const)
  test(`a room read before ${what} lands after its answer: the words of the answer still show`, async () => {
    counts()
    await openThenAsk()
    void editChannel(server, 'side', { about: 'mine', uid: 'u-side' })
    await settle()
    await edits[0]!(channel('side', { uid: 'u-side', ...answer }))
    await asks[0]!.answer()
    assert.deepEqual(aboutOfSide().slice(0, 2), [answer.about, 50])
  })

test("a channel's about is answered while a room read is on its way: what was heard of others before it is not lost", async () => {
  counts()
  await openThenAsk()
  await tell({ what: 'about', about: 'theirs', seq: 49 })
  void editChannel(server, 'side', { about: 'mine', uid: 'u-side' })
  await settle()
  await edits[0]!(channel('side', { uid: 'u-side', about: 'mine', save_seq: 50 }))
  await asks[0]!.answer()
  assert.deepEqual([about(), aboutOfSide()[0]], [['theirs', 49], 'mine'])
})

test("a channel's about is answered after a newer one was heard, and a room read without counts lands behind it: the newer words stay", async () => {
  await arrive(false)
  asks = []
  void editChannel(server, 'side', { name: 'calm', about: 'mine', uid: 'u-side' })
  await settle()
  await tell({ ...moves('side', 'calm'), uid: 'u-side', seq: 50 })
  await tell({ ...words('mine', 50), channel: 'calm' })
  truth = { ...truth, channels: truth.channels.map((one) => (one.uid === 'u-side' ? { ...one, name: 'calm', about: 'theirs' } : one)) }
  await tell({ ...words('theirs', 51), channel: 'calm' })
  holds = true
  void reloadRoom()
  await settle()
  await edits[0]!(channel('calm', { uid: 'u-side', about: 'mine', save_seq: 50 }))
  assert.deepEqual([asks.length, aboutOfSide()[0]], [1, 'theirs'])
  await asks[0]!.answer()
  assert.equal(aboutOfSide()[0], 'theirs')
})

test('the open lists are told of a ban or a lift, and of one from before the read only that it came late', async () => {
  const ban = (seq?: number) => ({ what: 'banned', who: 'dan', reason: 'spam', members: 1, seq })
  const lift = (seq?: number) => ({ what: 'unbanned', who: 'dan', seq })
  const told = async (...news: object[]) => {
    counts()
    await arrive(false)
    const heard: unknown[] = []
    const stop = store.sub(modListEventAtom, () => {
      const { seq: _seq, ...event } = store.get(modListEventAtom)!
      heard.push(event)
    })
    for (const one of news) await tell(one as Parameters<typeof tell>[0])
    stop()
    leaveRoom()
    await settle()
    return heard
  }
  const [banned, lifted] = [{ what: 'banned', who: 'dan', reason: 'spam' }, { what: 'unbanned', who: 'dan' }]
  assert.deepEqual(await told(ban(39), lift(38)), [{ what: 'late', at: 39 }, { what: 'late', at: 38 }])
  assert.deepEqual(await told(ban(40), lift(41)), [banned, lifted])
  assert.deepEqual(await told(ban(), lift()), [banned, lifted], 'an api that does not count')
  assert.deepEqual(await told(lift(51), ban(50)), [lifted], 'an older ban after a newer lift')
  assert.deepEqual(await told(ban(51), lift(50)), [banned], 'an older lift after a newer ban')
})

test('a room read long ago is read again at the next counted news, and only by who may save', async () => {
  for (const [save_seq, again] of [[40, 1], [undefined, 0]] as const) {
    counts({ save_seq } as object)
    await arrive(false)
    asks = []
    await tell({ what: 'about', about: 'soon', seq: 50 })
    assert.equal(asks.length, 0)
    truth = { ...truth, about: 'late', save_seq: save_seq && 60 } as Room
    mock.timers.tick(31 * 60_000)
    await settle()
    asks = []
    await tell({ what: 'color', color: '#222222', seq: 60 })
    await tell({ what: 'color', color: '#222222', seq: 60 })
    assert.equal(asks.length, again)
    leaveRoom()
    await settle()
  }
})
