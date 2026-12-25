import assert from 'node:assert/strict'
import { after, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
Object.assign(globalThis, { window: globalThis, document: page, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const general = { name: 'general', about: '', home: true }
const staff = { name: 'staff', about: '', home: false }
const crew = (channels: string[]) => ({ id: 'r1', name: 'crew', color: '#e06c75', perms: PERMS, channels, cooldown: 0 })
const roomWith = (channels: object[], roles: object[]) => ({
  name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles, channels, roster: [], roster_next: null, holders: {}
})

let room = roomWith([general], [crew([])])
const asked: string[] = []
let gate: Promise<void> | null = null
let down = false
globalThis.fetch = (async (path: string) => {
  asked.push(path)
  if (path.startsWith('/api/groups/club?')) {
    const answer = JSON.stringify(room)
    const failed = down
    await gate
    return failed ? new Response('{"error":"down"}', { status: 500 }) : new Response(answer)
  }
  return new Response(JSON.stringify(path.includes('/messages') ? {} : room))
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { keptBy } = await import('../src/app/explore/kept-by.ts')
const { store } = await import('../src/infra/store.ts')

const settle = () => new Promise((done) => setTimeout(done, 10))
const roomAsks = () => asked.filter((path) => path.startsWith('/api/groups/club?')).length
const names = () => store.get(roomAtom)?.channels?.map((c) => c.name)
async function hear(change: object) {
  port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group: 'club', ...change } } })
  await settle()
}

mock.timers.enable({ apis: ['setInterval'] })
startEvents()
after(leaveRoom)

beforeEach(async () => {
  leaveRoom()
  room = roomWith([general], [crew([])])
  enterRoom('club')
  await settle()
  asked.length = 0
})

const fact = (name = 'crew') => ({ id: 'r1', name, color: '#e06c75', perms: PERMS, cooldown: 0 })

test('a channel opened to everyone shows up though its role never listed it', async () => {
  assert.deepEqual(names(), ['general'])
  room = roomWith([general, staff], [crew([])])
  await hear({ what: 'role', role: fact(), channels_changed: true })
  assert.equal(roomAsks(), 1)
  assert.deepEqual(names(), ['general', 'staff'])
})

test('a deleted role that kept a channel asks the room again, one that kept none does not', async () => {
  room = roomWith([general, staff], [])
  await hear({ what: 'unrole', id: 'r1', channels_changed: false })
  assert.equal(roomAsks(), 0)
  await hear({ what: 'unrole', id: 'r1', channels_changed: true })
  assert.equal(roomAsks(), 1)
  assert.deepEqual(names(), ['general', 'staff'])
})

const hidden = () => store.get(roomAtom)?.channels?.filter((c) => c.hidden).map((c) => c.name)

test('a channel whose last role goes is hidden at once, one with another role is not', async () => {
  const zoo = { name: 'zoo', about: '', home: false }
  await keeping([general, staff, zoo], [crew(['staff', 'zoo']), { ...crew(['zoo']), id: 'r2' }])
  room = roomWith([general, { ...staff, hidden: true }, zoo], [{ ...crew(['zoo']), id: 'r2' }])
  const lift = shut()
  await hear({ what: 'unrole', id: 'r1', channels_changed: true })
  assert.deepEqual(hidden(), ['staff'])
  await lift()
  assert.deepEqual([names(), hidden()], [['general', 'staff', 'zoo'], ['staff']])
})

test('a hidden channel opened on purpose shows up for everyone', async () => {
  await keeping([general], [])
  room = roomWith([general, { ...staff, hidden: false }], [])
  await hear({ what: 'seers' })
  assert.equal(roomAsks(), 1)
  assert.deepEqual([names(), hidden()], [['general', 'staff'], []])
})

test('a renamed role keeps the channels it listed and asks nothing', async () => {
  leaveRoom()
  room = roomWith([general, staff], [crew(['staff'])])
  enterRoom('club')
  await settle()
  asked.length = 0
  await hear({ what: 'role', role: fact('team'), channels_changed: false })
  assert.equal(roomAsks(), 0)
  assert.deepEqual(store.get(roomAtom)?.roles.map((r) => [r.name, r.channels]), [['team', ['staff']]])
})

test('a change that lists the channels itself is still compared', async () => {
  await hear({ what: 'role', role: { ...fact(), channels: [] } })
  assert.equal(roomAsks(), 0)
  await hear({ what: 'role', role: { ...fact(), channels: ['staff'] } })
  assert.equal(roomAsks(), 1)
})

const lists = () => store.get(roomAtom)?.roles.map((r) => r.channels)
async function keeping(channels: object[], roles: object[]) {
  leaveRoom()
  room = roomWith(channels, roles)
  enterRoom('club')
  await settle()
  asked.length = 0
}

test('a renamed channel stays listed on the roles that keep it', async () => {
  await keeping([general, staff], [crew(['staff', 'zoo']), { ...crew(['zoo']), id: 'r2' }])
  await hear({ what: 'channel_renamed', channel: 'staff', name: 'backroom' })
  assert.deepEqual(names(), ['general', 'backroom'])
  assert.deepEqual(lists(), [['backroom', 'zoo'], ['zoo']])
  await hear({ what: 'role', role: fact('team'), channels_changed: false })
  assert.deepEqual(lists()?.[0], ['backroom', 'zoo'])
  assert.equal(roomAsks(), 0)
})

test('a channel put in a new order stays listed on its role', async () => {
  await keeping([general, staff], [crew(['staff'])])
  await hear({ what: 'channel_order', order: ['staff', 'general'] })
  assert.deepEqual(names(), ['staff', 'general'])
  assert.deepEqual(lists(), [['staff']])
})

test('a deleted channel leaves its role, so a new one by that name is not marked', async () => {
  await keeping([general, staff], [crew(['staff', 'zoo'])])
  await hear({ what: 'unchannel', channel: 'staff' })
  await hear({ what: 'channel', channel: staff })
  assert.deepEqual(names(), ['general', 'staff'])
  assert.deepEqual(lists(), [['zoo']])
})

const backroom = { ...staff, name: 'backroom' }
const rename = { what: 'channel_renamed', channel: 'staff', name: 'backroom' }
function shut() {
  let lift = () => {}
  gate = new Promise((done) => (lift = done))
  return async () => {
    gate = null
    lift()
    await settle()
  }
}

test('an answer read before a rename is asked for again, not shown', async () => {
  await keeping([general, staff], [crew([])])
  room = roomWith([general, staff], [crew(['staff'])])
  const lift = shut()
  await hear({ what: 'role', role: fact(), channels_changed: true })
  await hear(rename)
  room = roomWith([general, backroom], [crew(['backroom'])])
  await lift()
  assert.equal(roomAsks(), 2)
  assert.deepEqual(names(), ['general', 'backroom'])
  assert.deepEqual(lists(), [['backroom']])
})

test('an answer read in the middle of a rename is asked for again once', async () => {
  await keeping([general, backroom], [crew([])])
  room = roomWith([general, backroom], [crew(['backroom'])])
  await hear(rename)
  assert.deepEqual(lists(), [['backroom']])
  await hear(rename)
  assert.equal(roomAsks(), 1)
})

test('a failed second ask keeps the renamed channel on the page', async () => {
  await keeping([general, staff], [crew(['staff'])])
  const lift = shut()
  await hear({ what: 'role', role: fact(), channels_changed: true })
  await hear(rename)
  down = true
  await lift()
  down = false
  assert.equal(roomAsks(), 2)
  assert.deepEqual(names(), ['general', 'backroom'])
  assert.deepEqual(lists(), [['backroom']])
})

test('a page left while its answer crosses a rename asks and shows nothing more', async () => {
  await keeping([general, staff], [crew(['staff'])])
  const lift = shut()
  await hear({ what: 'role', role: fact(), channels_changed: true })
  await hear(rename)
  leaveRoom()
  await lift()
  assert.equal(roomAsks(), 1)
  assert.equal(store.get(roomAtom), null)
})

test('a saved channel is listed on the picked roles alone', () => {
  const roles = [crew(['a', 'staff']), { ...crew(['z']), id: 'r2' }]
  assert.deepEqual(keptBy(roles, 'staff', ['r2']).map((r) => r.channels), [['a'], ['staff', 'z']])
  assert.deepEqual(keptBy(roles, 'staff', []).map((r) => r.channels), [['a'], ['z']])
})
