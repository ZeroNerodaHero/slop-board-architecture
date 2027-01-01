import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

await import('./alias.ts')
Object.assign(globalThis, { window: globalThis, location: new URL('http://localhost/'), localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } })
const { api, ApiError, leftUnwritten, LEFT_WORDS } = await import('../src/infra/api.ts')
const { isOlder, banField, replayChanges, seenOf, withGroupChange } = await import('../src/infra/room-changes.ts')
const { pressedNow, pressedOn } = await import('../src/infra/in-turn.ts')
type GroupRoom = import('../src/infra/api.ts').GroupRoom
type GroupChange = import('../src/infra/frames.ts').GroupChange

const inner = globalThis.fetch
let sent: Record<string, unknown>[] = []
let answer: [number, unknown] = [200, {}]
const listen = () => {
  sent = []
  globalThis.fetch = (async (_: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init!.body)))
    return new Response(JSON.stringify(answer[1]), { status: answer[0], headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}
afterEach(() => {
  globalThis.fetch = inner
  answer = [200, {}]
})
const turn = (n: number, late: boolean, seen?: number) => ({ cut: new AbortController().signal, ended: () => undefined, pressed: { n, seen }, late })

test('a save says its page and its press, and what it had seen only when it is late', async () => {
  listen()
  await api.saveGroupAbout('moss', 'one', turn(3, false, 40))
  await api.saveGroupAbout('moss', 'two', turn(4, true, 41))
  await api.saveGroupAbout('moss', 'three', turn(5, true))
  await api.saveGroupAbout('moss', 'four')
  const page = (sent[0]!.turn as { page: string }).page
  assert.match(page, /^[0-9a-f]{32}$/)
  assert.deepEqual(sent, [
    { about: 'one', turn: { page, n: 3 } },
    { about: 'two', turn: { page, n: 4, seen: 41 } },
    { about: 'three', turn: { page, n: 5 } },
    { about: 'four' }
  ])
})

test('a late save names the pages before it, a first try and one without a counter do not', async () => {
  listen()
  const after: [string, number][] = [['old', 2]]
  const press = (late: boolean, seen?: number) => ({ ...turn(1, late, seen), pressed: { n: 1, seen, after } })
  for (const one of [press(true, 4), press(false, 4), press(true)]) await api.saveGroupAbout('moss', 'one', one)
  assert.deepEqual(sent.map(({ turn }) => (turn as { after?: unknown }).after), [after, undefined, undefined])
})

test('a field that comes from an older press keeps the number of that press', async () => {
  listen()
  const whole = { name: 'crew', color: '#ffffff', perms: {}, channels: [], cooldown: 5 } as never
  await api.saveRole('moss', 'r1', { name: 'crew', cooldown: 5 }, whole, turn(9, true, 50), { cooldown: { n: 8, seen: 44 } })
  const { page, ...rest } = sent[0]!.turn as { page: string }
  assert.ok(page)
  assert.deepEqual([sent[0]!.name, rest], ['crew', { n: 9, seen: 50, parts: { cooldown: { n: 8, seen: 44 } } }])
})

test('a save left unwritten is told apart from any other refusal', async () => {
  listen()
  answer = [409, { error: LEFT_WORDS, code: 'save_left' }]
  const left = await api.saveGroupAbout('moss', 'one', turn(6, true, 1)).catch((err: unknown) => err)
  assert.ok(left instanceof ApiError && leftUnwritten(left) && left.message === 'changed somewhere else')
  for (const other of [[409, { error: 'name taken' }], [409, { error: 'no', code: 'channel_changed' }], [403, {}]] as [number, unknown][]) {
    answer = other
    assert.equal(leftUnwritten(await api.saveGroupAbout('moss', 'one', turn(7, false)).catch((err: unknown) => err)), false)
  }
})

const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true }
const crew = (name: string) => ({ id: 'r1', name, color: '#ffffff', perms: PERMS })
const club = (more: object = {}) =>
  ({
    name: 'moss', title: 'moss', about: 'first', tab_title: 'first', color: '#111111', badge: 'AA', owner_role: 'first', roster: [], save_seq: 40,
    roles: [{ ...crew('first'), channels: [] }], channels: [{ name: 'music', uid: 'u2', cooldown: 1, save_seq: 10 }, { name: 'rocks', uid: 'u3', cooldown: 1 }], ...more
  }) as unknown as GroupRoom
const hears = (from: GroupRoom, ...news: object[]) => news.reduce((room: GroupRoom, change) => withGroupChange(room, change as GroupChange, 'ann'), from)
const music = (room: GroupRoom) => room.channels!.find(({ uid }) => uid === 'u2')!
const FIELDS: [field: Parameters<typeof seenOf>[1], news: (word: string) => object, shown: (room: GroupRoom) => unknown, of: (room: GroupRoom) => Parameters<typeof seenOf>[0]][] = [
  ['about', (about) => ({ what: 'about', about }), (room) => room.about, (room) => room],
  ['tab_title', (tab_title) => ({ what: 'tab_title', tab_title }), (room) => room.tab_title, (room) => room],
  ['color', (color) => ({ what: 'color', color }), (room) => room.color, (room) => room],
  ['title', (title) => ({ what: 'title', title, renamed_at: 1 }), (room) => room.title, (room) => room],
  ['badge', (badge) => ({ what: 'badge', badge, badge_changed_at: 1 }), (room) => room.badge, (room) => room],
  ['owner_role', (name) => ({ what: 'owner_role', name }), (room) => room.owner_role, (room) => room],
  ['role:r1', (name) => ({ what: 'role', role: crew(name) }), (room) => room.roles[0]!.name, (room) => room],
  ['cooldown', (word) => ({ what: 'channel_cooldown', channel: 'music', uid: 'u2', cooldown: word }), (room) => music(room).cooldown, music]
]

for (const [field, news, shown, of] of FIELDS)
  test(`${field}: two news in the wrong order leave the newer value, and what was seen belongs to it`, () => {
    const older = { ...news('older'), seq: 50 }
    const newer = { ...news('newer'), seq: 51 }
    for (const order of [[older, newer], [newer, older], [newer, older, newer], [newer, newer, older]]) {
      const room = hears(club(), ...order)
      assert.deepEqual([shown(room), seenOf(of(room), field)], ['newer', 51])
    }
    const one = hears(club(), older)
    assert.deepEqual([shown(one), seenOf(of(one), field)], ['older', 50])
    const old = hears(club(), { ...news('ancient'), seq: 9 })
    assert.deepEqual([shown(old), seenOf(of(old), field)], [shown(club()), of(club())!.save_seq], 'the room was read after it')
    const none = hears(club(), newer, news('plain'))
    assert.equal(shown(none), 'plain', 'news of an api that does not count are taken as they come')
  })

test('news of one field say nothing about another', () => {
  const room = hears(club(), { what: 'about', about: 'a', seq: 50 }, { what: 'channel_cooldown', channel: 'music', uid: 'u2', cooldown: 5, seq: 60 })
  assert.deepEqual([seenOf(room, 'about'), seenOf(room, 'color'), seenOf(room, 'role:r1'), room.save_seq], [50, 40, 40, 40])
  assert.deepEqual([seenOf(music(room), 'cooldown'), seenOf(music(room), 'name'), seenOf(music(room), 'seers'), seenOf(room.channels![1], 'cooldown')], [60, 10, 10, undefined])
  assert.equal(seenOf(hears(club({ save_seq: undefined }), { what: 'about', about: 'a', seq: 30 }), 'about'), undefined, 'a room without a counter has seen nothing')
})

test('who only made a channel has the number of its name, and of nothing else', () => {
  const rooms = (name_seq?: number) => club({ save_seq: undefined, channels: [{ name: 'music', uid: 'u2', cooldown: 1, name_seq }] })
  const fields = (room: GroupRoom) => (['name', 'about', 'cooldown', 'seers'] as const).map((field) => seenOf(music(room), field))
  const renamed = (seq: number) => ({ what: 'channel_renamed', channel: 'songs', name: 'music', uid: 'u2', seq }) as GroupChange
  assert.deepEqual(fields(rooms(10)), [10, undefined, undefined, undefined])
  assert.deepEqual([9, 10, 11].map((seq) => isOlder(rooms(10), renamed(seq))), [true, false, false], 'news from before the read')
  const heard = hears(rooms(10), renamed(12), { what: 'channel_cooldown', channel: 'music', uid: 'u2', cooldown: 5, seq: 20 })
  assert.deepEqual([fields(heard), music(heard).cooldown], [[12, undefined, undefined, undefined], 5], 'a cooldown does not move it')
  assert.deepEqual(fields(rooms()), [undefined, undefined, undefined, undefined], 'an older api gives none')
})

const made = { what: 'channel', channel: { name: 'fern', uid: 'u5', about: '', made_by: 'pal1', cooldown: 0, kind: 'text', user_limit: 0, home: false } }
const sights = (room: GroupRoom) => (['name', 'cooldown', 'seers'] as const).map((field) => seenOf(room.channels!.find(({ uid }) => uid === 'u5'), field))

test('a channel that came by its news was seen before its first change, and each counted news of it moves its own number only', () => {
  const room = hears(club({ perms: PERMS }), made)
  assert.deepEqual(sights(room), [0, 0, 0])
  const cooled = hears(room, { what: 'channel_cooldown', channel: 'fern', uid: 'u5', cooldown: 5, seq: 1 })
  assert.deepEqual([sights(cooled), cooled.channels!.at(-1)!.cooldown], [[0, 1, 0], 5])
  const named = hears(cooled, { what: 'seers_saved', channel: 'fern', uid: 'u5', roles: [], hidden: false, seq: 2 })
  assert.deepEqual(sights(named), [0, 1, 2])
  assert.deepEqual(sights(hears(named, made)), [0, 1, 2], 'the news of a channel that is there says nothing new')
})

test('who has no channels power is given no number for a channel that came by its news, also when they made it', () => {
  const mine = { ...made, channel: { ...made.channel, made_by: 'ann' } }
  const none = Object.fromEntries(Object.keys(PERMS).map((power) => [power, false]))
  for (const more of [{ perms: none, save_seq: undefined }, { perms: { ...none, ban: true } }]) {
    const room = hears(club(more), mine)
    assert.deepEqual([room.channels!.at(-1)!.can_edit, sights(room)], [true, [undefined, undefined, undefined]])
  }
  assert.deepEqual(sights(hears(club({ perms: PERMS, save_seq: undefined }), made)), [undefined, undefined, undefined], 'an api that does not count')
})

test('the news of a cooldown finds its channel under a newer name', () => {
  const [renamed] = [club({ channels: [{ name: 'tunes', uid: 'u2', cooldown: 1, save_seq: 10 }, { name: 'music', uid: 'u4', cooldown: 1, save_seq: 1 }] })]
  assert.deepEqual(hears(renamed, { what: 'channel_cooldown', channel: 'music', uid: 'u2', cooldown: 5, seq: 30 }).channels!.map(({ cooldown }) => cooldown), [5, 1])
  assert.deepEqual(hears(renamed, { what: 'channel_cooldown', channel: 'music', cooldown: 5 }).channels!.map(({ cooldown }) => cooldown), [1, 5])
})

test('an older ban still takes its member off the list, and an older lift leaves the ban seen', () => {
  const room = hears(club({ roster: [{ name: 'pal1', roles: [] }] }), { what: 'unbanned', who: 'pal1', seq: 51 }, { what: 'banned', who: 'pal1', reason: '', members: 1, seq: 50 })
  assert.deepEqual([room.roster, seenOf(room, banField('Pal1')), seenOf(room, banField('pal2'))], [[], 51, 40])
})

test('a ban from before the read of the group leaves the list, the roles and the member count of the read, and one from after it does not', () => {
  const read = club({ members: 9, roster: [{ name: 'fern', roles: [] }, { name: 'pal1', roles: [] }], holders: { r1: ['pal1'] } })
  const ban = (seq?: number) => ({ what: 'banned', who: 'pal1', reason: '', members: 4, seq })
  const shown = ({ members, roster, holders }: GroupRoom) => [members, roster!.map(({ name }) => name), holders]
  const there = [9, ['fern', 'pal1'], { r1: ['pal1'] }]
  const gone = [4, ['fern'], {}]
  assert.deepEqual(shown(hears(read, ban(39))), there)
  assert.deepEqual(shown(replayChanges(read, [ban(39)] as GroupChange[], 'ann', []).room), there, 'heard while the group was read')
  assert.deepEqual(shown(hears(read, { what: 'unbanned', who: 'pal1', seq: 41 }, ban(39))), there)
  for (const news of [[ban(40)], [ban(41)], [ban(39), ban(41)], [ban()]]) assert.deepEqual(shown(hears(read, ...news)), gone)
  assert.deepEqual(shown(hears({ ...read, save_seq: undefined }, ban(39))), gone, 'a read without a counter')
})

test('news heard while the room was read are laid over it only when they are newer', () => {
  const heard = [{ what: 'about', about: 'newest', seq: 52 }, { what: 'about', about: 'older', seq: 51 }, { what: 'color', color: '#222222', seq: 39 }] as GroupChange[]
  const { room } = replayChanges(club(), heard, 'ann', [])
  assert.deepEqual([room.about, seenOf(room, 'about'), room.color, seenOf(room, 'color')], ['newest', 52, '#111111', 40])
})

test('a press of a form names for each of its fields what was seen of that field', () => {
  const pressed = pressedNow({ name: 3, cooldown: 7, seers: undefined })
  assert.deepEqual(['name', 'cooldown', 'seers'].map((field) => pressedOn(pressed, field).seen), [3, 7, undefined])
  assert.equal('sights' in pressedOn(pressed, 'name'), false)
  assert.equal(pressedOn(pressedNow(9), 'name').seen, 9)
})
