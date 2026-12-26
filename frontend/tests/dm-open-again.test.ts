import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), {
  visibilityState: 'visible',
  querySelectorAll: () => [] as unknown[],
  documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
})
const win = Object.assign(new EventTarget(), {
  location: new URL('http://localhost/'),
  matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
})
Object.assign(globalThis, { __BUILD__: 'test', window: win, location: new URL('http://localhost/'), document: page })

type Fails = 'cut' | { status: number; body?: object }
let asks: { name: string; at: number }[] = []
let puts: string[] = []
let reports = 0
let running = 0
let most = 0
let always: Fails | null = null
let gate: Promise<void> | null = null

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = decodeURIComponent(new URL(String(input), 'http://localhost').pathname)
  if (path === '/api/errors') reports += 1
  const peer = /^\/api\/dm\/([^/]+)(\/read)?$/.exec(path)
  if (!peer) return Response.json([])
  const name = peer[1]!
  if (peer[2]) {
    puts.push(`${name} ${(JSON.parse(String(init.body)) as { id: number }).id}`)
    return new Response(null, { status: 204 })
  }
  asks.push({ name, at: Date.now() })
  const fail = always
  running += 1
  most = Math.max(most, running)
  await gate
  running -= 1
  if (fail === 'cut') throw new TypeError('Failed to fetch')
  if (fail) return Response.json(fail.body ?? { error: 'down' }, { status: fail.status })
  return Response.json({ name, friends: true, lines: [6, 7].map((id) => ({ id, from: name, to: 'ann', text: 'words', at: id, images: [], reply: null })) })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { append, closeAllDms, dmNoticeAtom, dmsAtom, dmsShown, dmThreadsAtom, hideDms, lineOf, loadThread, openDmWith, pickDm, selectDm } = await import('../src/infra/atoms/dm-atoms.ts')

const person = (name: string, unread: number) => ({ id: name, name, avatar: null, verified: true, bio: '', presence: 'online' as const, unread })
const unread = (name = 'bob') => store.get(dmsAtom).find((d) => d.name === name)?.unread
const thread = (name = 'bob') => store.get(dmThreadsAtom)[name]
const answered = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}
async function pass(ms: number, step = 50) {
  for (let gone = 0; gone < ms; gone += step) {
    mock.timers.tick(step)
    await answered()
  }
}
const times = (name = 'bob') => asks.filter((ask) => ask.name === name).map((ask) => ask.at)
const open = async (name = 'bob') => {
  openDmWith(name)
  await answered()
}
const seen = async (state: 'visible' | 'hidden') => {
  page.visibilityState = state
  page.dispatchEvent(new Event('visibilitychange'))
  await answered()
}
function hold() {
  let free: () => void = () => undefined
  gate = new Promise((done) => (free = done))
  return async () => {
    gate = null
    free()
    await answered()
  }
}
const random = Math.random
let away = () => undefined as void

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  Math.random = () => 0
  page.visibilityState = 'visible'
  asks = []
  puts = []
  reports = 0
  most = 0
  always = null
  gate = null
  store.set(meAtom, 'ann')
  closeAllDms()
  store.set(dmsAtom, [person('bob', 2), person('cat', 1)])
  away = dmsShown()
})

afterEach(async () => {
  always = null
  gate = null
  away()
  closeAllDms()
  await answered()
  mock.timers.reset()
  Math.random = random
})

for (const fail of ['cut', { status: 503 }, { status: 500 }] as const)
  test(`a chat that could not load (${fail === 'cut' ? fail : fail.status}) asks again by itself, and is read once it is there`, async () => {
    always = fail
    await open()
    await pass(5000)
    assert.deepEqual([thread()?.failed, thread()?.loaded, unread(), puts], [true, false, 2, []])
    always = null
    await pass(60_000)
    assert.deepEqual(times(), [0, 250, 750, 1750, 3750, 7750])
    assert.deepEqual([thread()?.failed, thread()?.loaded, thread()?.lines.length, unread(), puts], [false, true, 2, 0, ['bob 7']])
  })

test('the pauses grow while it fails, and only the first failure is reported', async () => {
  always = { status: 500, body: { error: 'down for long' } }
  await open()
  await pass(600_000, 250)
  assert.deepEqual(times().slice(0, 9), [0, 250, 750, 1750, 3750, 7750, 15_750, 31_750, 61_750])
  assert.ok(asks.length <= 28, `${asks.length} asks in ten minutes`)
  assert.equal(most, 1)
  assert.equal(reports, 1)
})

test('asking again changes nothing on the page and says nothing', async () => {
  append('bob', lineOf({ id: 7, from: 'bob', text: 'words', at: 7 } as never), 7)
  always = { status: 503 }
  await open()
  const states = new Set<string>()
  const quit = store.sub(dmThreadsAtom, () => states.add(JSON.stringify([thread()?.failed, thread()?.loaded, thread()?.lines.length])))
  await pass(30_000)
  quit()
  assert.ok(asks.length > 4)
  assert.deepEqual([...states], [JSON.stringify([true, false, 1])])
  assert.equal(store.get(dmNoticeAtom), null)
  always = null
  await pass(40_000)
  assert.deepEqual([thread()?.lines.map((l) => l.id), unread(), puts], [[6, 7], 0, ['bob 7']])
})

for (const status of [400, 401, 403, 404, 409])
  test(`an answer of ${status} is not asked for again, also on a return to the page, and "try again" still asks`, async () => {
    always = { status }
    await open()
    await pass(120_000, 1000)
    win.dispatchEvent(new Event('online'))
    await seen('hidden')
    await seen('visible')
    await pass(10_000)
    assert.deepEqual(times(), [0])
    assert.equal(thread()?.failed, true)
    always = null
    await loadThread('bob')
    assert.deepEqual([asks.length, thread()?.loaded, unread()], [2, true, 0])
  })

test('a refusal with a wait is waited out', async () => {
  always = { status: 429, body: { error: 'slow down', retry_after: 10 } }
  await open()
  always = null
  await pass(60_000, 250)
  assert.deepEqual(times(), [0, 10_250])
})

test('"try again" between two asks makes one request, and the next pause goes on from there', async () => {
  always = 'cut'
  await open()
  await pass(4000)
  const was = asks.length
  void loadThread('bob')
  assert.equal(thread()?.failed, false)
  await answered()
  assert.equal(asks.length, was + 1)
  assert.equal(thread()?.failed, true)
  always = null
  await loadThread('bob')
  await pass(60_000)
  assert.equal(asks.length, was + 2)
  assert.deepEqual([most, puts], [1, ['bob 7']])
})

test('"try again" while an ask is on its way joins it, and shows that it loads', async () => {
  always = 'cut'
  await open()
  const land = hold()
  await pass(300)
  assert.deepEqual([asks.length, thread()?.failed], [2, true])
  void loadThread('bob')
  void loadThread('bob')
  await answered()
  assert.deepEqual([asks.length, thread()?.failed], [2, false])
  await land()
  assert.equal(thread()?.failed, true)
  always = null
  await pass(5000)
  assert.deepEqual([most, asks.length, thread()?.loaded, puts], [1, 3, true, ['bob 7']])
})

for (const [what, leave] of [['closed', hideDms], ['left for the list', pickDm]] as const)
  test(`a chat that is ${what} is not asked for again and nothing is read`, async () => {
    always = 'cut'
    await open()
    await pass(1000)
    const was = asks.length
    leave()
    always = null
    await pass(120_000, 1000)
    win.dispatchEvent(new Event('online'))
    await pass(5000)
    assert.deepEqual([asks.length, unread(), puts], [was, 2, []])
    await open()
    assert.deepEqual([asks.length, unread(), puts], [was + 1, 0, ['bob 7']])
  })

test('a chat closed with an ask on its way is not read by the answer', async () => {
  always = 'cut'
  await open()
  always = null
  const land = hold()
  await pass(300)
  hideDms()
  await land()
  await pass(60_000, 1000)
  assert.deepEqual([asks.length, thread()?.loaded, unread(), puts], [2, true, 2, []])
})

test('another chat picked meanwhile is the only one asked for', async () => {
  always = 'cut'
  await open()
  await pass(1000)
  const was = times().length
  selectDm('cat')
  await pass(2000)
  always = null
  await pass(60_000)
  assert.equal(times().length, was)
  assert.deepEqual([unread('bob'), unread('cat'), puts], [2, 0, ['cat 7']])
})

test('a page out of sight asks for nothing and reads nothing, and asks once when it is seen', async () => {
  always = 'cut'
  await open()
  await pass(1000)
  await seen('hidden')
  always = null
  const was = asks.length
  await pass(300_000, 1000)
  win.dispatchEvent(new Event('online'))
  await pass(1000)
  assert.deepEqual([asks.length, unread(), puts], [was, 2, []])
  await seen('visible')
  await pass(60_000)
  assert.deepEqual([asks.length, unread(), puts], [was + 1, 0, ['bob 7']])
})

test('an answer that comes to a page out of sight reads nothing', async () => {
  always = 'cut'
  await open()
  always = null
  const land = hold()
  await pass(300)
  await seen('hidden')
  await land()
  await pass(60_000, 1000)
  assert.deepEqual([asks.length, thread()?.loaded, unread(), puts], [2, true, 2, []])
})

test('a chat whose window was not drawn yet asks again once it is', async () => {
  away()
  always = 'cut'
  await open()
  always = null
  await pass(60_000, 1000)
  assert.deepEqual([asks.length, puts], [1, []])
  away = dmsShown()
  await pass(1000)
  assert.deepEqual([asks.length, unread(), puts], [2, 0, ['bob 7']])
})

test('an account that is left is not asked for again', async () => {
  always = 'cut'
  await open()
  const was = store.get(accountAtom)
  store.set(meAtom, 'eve')
  closeAllDms()
  always = null
  await pass(120_000, 1000)
  assert.notEqual(store.get(accountAtom), was)
  assert.deepEqual([asks.length, puts], [1, []])
})
