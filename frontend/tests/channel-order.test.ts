import assert from 'node:assert/strict'
import { after, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })

const PERMS = { appearance: false, roles: false, channels: true, kick: false, ban: false }
const clubWith = (...names: string[]) => ({
  name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: true, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [], channels: names.map((name) => ({ name, about: '', home: name === 'general' })), roster: [], roster_next: null, holders: {}, muted: []
})

let club = clubWith()
let asked: string[] = []
let answers: ((status: number) => void)[] = []
let slow = false
let waiting: ((status: number) => void)[] = []

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const ask = `${init?.method ?? 'GET'} ${path}`
  asked.push(ask)
  if (ask === 'PUT /api/groups/club/channels') {
    const status = await new Promise<number>((done) => answers.push(done))
    return status === 200 ? new Response('{"order":[]}') : new Response('{"error":"no such channel: old"}', { status })
  }
  if (slow && ask.startsWith('GET /api/groups/club?')) {
    const answer = JSON.stringify(club)
    const status = await new Promise<number>((done) => waiting.push(done))
    return new Response(status === 200 ? answer : '{"error":"down"}', { status })
  }
  return new Response(JSON.stringify(path.startsWith('/api/groups/club?') ? club : {}))
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { enterRoom, leaveRoom, roomAtom, roomErrorAtom, setChannelOrder } = await import('../src/infra/atoms/room-atoms.ts')

const settle = () => new Promise((done) => setImmediate(() => setImmediate(() => setImmediate(done))))
const hear = async (frame: object) => {
  port.onmessage?.({ data: { kind: 'frame', frame: { type: 'group', group: 'club', ...frame } } })
  await settle()
}
const names = () => store.get(roomAtom)?.channels?.map((c) => c.name)
const roomAsks = () => asked.filter((one) => one.startsWith('GET /api/groups/club?')).length
const renamed = { what: 'channel_renamed', channel: 'old', name: 'fresh' }

mock.timers.enable({ apis: ['setInterval'] })
startEvents()
after(leaveRoom)

beforeEach(async () => {
  leaveRoom()
  club = clubWith('general', 'old', 'a', 'b')
  answers = []
  slow = false
  waiting = []
  enterRoom('club')
  await settle()
  asked = []
})

test('a refused order leaves a channel renamed meanwhile in its place', async () => {
  const moving = setChannelOrder('club', ['general', 'a', 'b', 'old'])
  await settle()
  assert.deepEqual(names(), ['general', 'a', 'b', 'old'])
  club = clubWith('general', 'fresh', 'a', 'b')
  await hear(renamed)
  answers[0]!(400)
  await assert.rejects(moving, /no such channel/)
  await settle()
  assert.deepEqual(names(), ['general', 'fresh', 'a', 'b'])
  assert.equal(roomAsks(), 1)
})

test('a refused order that named a channel by its old name shows the new one', async () => {
  const moving = setChannelOrder('club', ['general', 'a', 'old', 'b'])
  await settle()
  club = clubWith('general', 'fresh', 'a', 'b')
  answers[0]!(400)
  await assert.rejects(moving, /no such channel/)
  await settle()
  assert.deepEqual(names(), ['general', 'fresh', 'a', 'b'])
})

test('a saved order asks for nothing', async () => {
  const moving = setChannelOrder('club', ['general', 'a', 'b', 'old'])
  await settle()
  await hear({ what: 'channel_order', order: ['general', 'a', 'b', 'old'] })
  answers[0]!(200)
  await moving
  await settle()
  assert.deepEqual(names(), ['general', 'a', 'b', 'old'])
  assert.equal(roomAsks(), 0)
})

test('a new order that comes before the rename it follows keeps the renamed channel in its place', async () => {
  club = clubWith('general', 'a', 'fresh', 'b')
  await hear({ what: 'channel_order', order: ['general', 'a', 'fresh', 'b'] })
  await hear(renamed)
  assert.deepEqual(names(), ['general', 'a', 'fresh', 'b'])
})

test('a new order that names a channel by its old name keeps the renamed channel in its place', async () => {
  await hear(renamed)
  club = clubWith('general', 'a', 'fresh', 'b')
  await hear({ what: 'channel_order', order: ['general', 'a', 'old', 'b'] })
  assert.deepEqual(names(), ['general', 'a', 'fresh', 'b'])
})

test('a group left while its order is refused is not asked for again', async () => {
  const moving = setChannelOrder('club', ['general', 'a', 'b', 'old'])
  await settle()
  leaveRoom()
  answers[0]!(400)
  await assert.rejects(moving, /no such channel/)
  await settle()
  assert.equal(roomAsks(), 0)
  assert.equal(store.get(roomAtom), null)
})

const viewers = { 'signing out': null, 'signing in': 'ann', 'switching accounts': 'bob' }
const reenter = async (who: string | null, ...channels: string[]) => {
  leaveRoom()
  store.set(meAtom, who)
  club = clubWith(...channels)
  enterRoom('club')
  await settle()
}

for (const [way, next] of Object.entries(viewers)) {
  for (const status of [200, 500]) {
    test(`${way} while a refused order is read again (${status}) shows only the next viewer's channels`, async () => {
      store.set(meAtom, way === 'signing in' ? null : 'ann')
      const moving = setChannelOrder('club', ['general', 'a', 'b', 'old'])
      await settle()
      club = clubWith('general', 'kept', 'a', 'b')
      slow = true
      answers[0]!(400)
      await assert.rejects(moving, /no such channel/)
      await settle()
      assert.equal(waiting.length, 1)
      slow = false
      await reenter(next, 'general', 'b', 'a')
      waiting[0]!(status)
      await settle()
      assert.deepEqual(names(), ['general', 'b', 'a'])
      assert.equal(store.get(roomErrorAtom), '')
    })
  }

  test(`${way} before an order is refused leaves the next viewer's channels alone`, async () => {
    store.set(meAtom, way === 'signing in' ? null : 'ann')
    const moving = setChannelOrder('club', ['general', 'a', 'b', 'old'])
    await settle()
    await reenter(next, 'general', 'b', 'a')
    asked = []
    answers[0]!(400)
    await assert.rejects(moving, /no such channel/)
    await settle()
    assert.deepEqual(names(), ['general', 'b', 'a'])
    assert.equal(roomAsks(), 0)
  })
}

test('a refused order whose second read fails goes back to the order before', async () => {
  const moving = setChannelOrder('club', ['general', 'a', 'b', 'old'])
  await settle()
  slow = true
  answers[0]!(400)
  await assert.rejects(moving, /no such channel/)
  await settle()
  waiting[0]!(500)
  await settle()
  assert.deepEqual(names(), ['general', 'old', 'a', 'b'])
})
