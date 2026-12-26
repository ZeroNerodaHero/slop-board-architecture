import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), {
  visibilityState: 'visible',
  documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
})
const win = Object.assign(new EventTarget(), {
  location: new URL('http://localhost/'),
  matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
})
Object.assign(globalThis, { __BUILD__: 'test', window: win, location: new URL('http://localhost/'), document: page })

type Fails = 'cut' | { status: number; body?: object }
let puts: { name: string; id: number; at: number }[] = []
let fails: Fails[] = []
let always: Fails | null = null
let held: Promise<void> | null = null

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = decodeURIComponent(new URL(String(input), 'http://localhost').pathname)
  const peer = /^\/api\/dm\/([^/]+)(\/read)?$/.exec(path)
  if (!peer) return Response.json([])
  const name = peer[1]!
  if (!peer[2]) return Response.json({ name, friends: true, lines: [{ id: 7, from: name, to: 'ann', text: 'words', at: 7, images: [], reply: null }] })
  puts.push({ name, id: (JSON.parse(String(init.body)) as { id: number }).id, at: Date.now() })
  const fail = always ?? fails.shift()
  await held
  if (fail === 'cut') throw new TypeError('Failed to fetch')
  return fail ? Response.json(fail.body ?? { error: 'no' }, { status: fail.status }) : new Response(null, { status: 204 })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmsAtom, dmsShown, hideDms, markRead, openDmWith, pickDm, selectDm } = await import('../src/infra/atoms/dm-atoms.ts')

const person = (name: string, unread: number) => ({ id: name, name, avatar: null, verified: true, bio: '', presence: 'online' as const, unread })
const unread = (name = 'bob') => store.get(dmsAtom).find((d) => d.name === name)?.unread
const answered = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done))
}
async function pass(ms: number, step = 50) {
  for (let gone = 0; gone < ms; gone += step) {
    mock.timers.tick(step)
    await answered()
  }
}
const times = () => puts.map((put) => put.at)
const open = async () => {
  openDmWith('bob')
  await answered()
}
const random = Math.random
let away = () => undefined as void

beforeEach(async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  Math.random = () => 0
  page.visibilityState = 'visible'
  puts = []
  fails = []
  always = null
  held = null
  store.set(meAtom, 'ann')
  closeAllDms()
  store.set(dmsAtom, [person('bob', 3), person('cat', 2)])
  away = dmsShown()
})

afterEach(async () => {
  always = null
  away()
  closeAllDms()
  await answered()
  mock.timers.reset()
  Math.random = random
})

test('a mark that lands goes out once', async () => {
  await open()
  await pass(60_000, 1000)
  assert.deepEqual(puts, [{ name: 'bob', id: 7, at: 0 }])
})

for (const fail of ['cut', { status: 503 }] as const)
  test(`a mark that is lost (${fail === 'cut' ? fail : fail.status}) is sent again while the chat stays open, until it lands`, async () => {
    fails = [fail, fail]
    await open()
    assert.deepEqual(times(), [0])
    await pass(200)
    assert.deepEqual(times(), [0])
    await pass(60_000)
    assert.deepEqual(times(), [0, 250, 750])
    assert.deepEqual(puts.at(-1), { name: 'bob', id: 7, at: 750 })
    assert.equal(unread(), 0)
  })

test('a mark is sent ever more slowly while it fails, and lands by itself once the server answers', async () => {
  always = 'cut'
  await open()
  await pass(600_000, 250)
  assert.deepEqual(times().slice(0, 9), [0, 250, 750, 1750, 3750, 7750, 15_750, 31_750, 61_750])
  assert.ok(puts.length <= 28, `${puts.length} marks in ten minutes`)
  const lost = puts.length
  always = null
  await pass(30_000, 250)
  assert.equal(puts.length, lost + 1)
  await pass(60_000, 250)
  win.dispatchEvent(new Event('online'))
  await pass(5000, 250)
  assert.equal(puts.length, lost + 1)
})

test('a return to the page sends a lost mark at once, however long it failed', async () => {
  always = 'cut'
  await open()
  await pass(70_000, 250)
  const lost = puts.length
  always = null
  win.dispatchEvent(new Event('online'))
  await answered()
  await pass(50)
  assert.equal(puts.length, lost + 1)
  await pass(60_000, 250)
  assert.equal(puts.length, lost + 1)
})

test('a refusal with a wait is waited out', async () => {
  fails = [{ status: 429, body: { error: 'slow down', retry_after: 10 } }]
  await open()
  await pass(60_000, 250)
  assert.deepEqual(times(), [0, 10_250])
})

for (const status of [409, 403, 401])
  test(`a mark refused with ${status} is not sent again, also on a return to the page`, async () => {
    fails = [{ status, body: { error: 'no', code: 'post_as_changed' } }]
    await open()
    await pass(30_000, 250)
    for (const type of ['online', 'focus', 'pageshow']) win.dispatchEvent(new Event(type))
    await pass(30_000, 250)
    assert.equal(puts.length, 1)
  })

const ENDS: [string, () => void][] = [
  ['the chat window closes', hideDms],
  ['the list of chats shows', pickDm],
  ['the window is not drawn any more', () => away()],
  ['the login changes', () => store.set(accountAtom, store.get(accountAtom) + 1)],
  ['another chat opens', () => selectDm('cat')]
]
for (const [what, end] of ENDS)
  for (const onItsWay of [false, true])
    test(`no mark is sent again once ${what}${onItsWay ? ' with one on its way' : ''}`, async () => {
      fails = ['cut']
      let come: () => void = () => undefined
      if (onItsWay) held = new Promise((done) => (come = done))
      await open()
      end()
      held = null
      come()
      await answered()
      win.dispatchEvent(new Event('online'))
      await pass(30_000, 250)
      assert.equal(puts.filter((put) => put.name === 'bob').length, 1)
    })

test('a hidden page sends nothing again, and one mark when it is seen', async () => {
  fails = ['cut']
  await open()
  page.visibilityState = 'hidden'
  await pass(30_000, 250)
  assert.equal(puts.length, 1)
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  markRead('bob')
  await pass(30_000, 250)
  assert.equal(puts.length, 2)
})
