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
globalThis.fetch = (async (path: string) => {
  asked.push(path)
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

test('a saved channel is listed on the picked roles alone', () => {
  const roles = [crew(['a', 'staff']), { ...crew(['z']), id: 'r2' }]
  assert.deepEqual(keptBy(roles, 'staff', ['r2']).map((r) => r.channels), [['a'], ['staff', 'z']])
  assert.deepEqual(keptBy(roles, 'staff', []).map((r) => r.channels), [['a'], ['z']])
})
