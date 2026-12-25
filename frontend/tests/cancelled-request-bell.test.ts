import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, hold, leave, link, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage([], '/', /\/nothing\.tsx$/)

const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom, unreadNotificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')

const INBOX = '/api/notifications'
const START = 1_800_000_000_000
const ASKED = 41

type Row = { id: number; read: boolean }
let who: string | null = 'ann'
let inbox: Row[] = []
let failing: (() => Response) | null = null
const itemOf = ({ id, read }: Row) => ({ id, kind: 'follow', name: 'bob', actor: 'id-bob', verified: true, avatar: null, at: START, read, text: '', session: null, channel: null })
stage.answer = (path) => {
  if (path === '/api/me') return says(200, { name: who, account: !!who })
  if (path === INBOX) return failing ?? says(200, { settings: {}, items: inbox.map(itemOf) })
  return says(200, path === '/api/anon-requests' ? { requests: [] } : path === '/api/dms' || path === '/api/following' ? [] : {})
}
const frame = (type: string, more: object) => event({ kind: 'frame', frame: { type, ...more } })
const cancelled = (id = ASKED) => {
  inbox = inbox.filter((row) => row.id !== id)
  frame('notify_removed', { name: who, id })
}
const askedAgain = (row: Row, name = who) => {
  inbox = [row, ...inbox]
  frame('notify_back', { name, id: row.id })
}
const rows = () => store.get(notificationsAtom)?.map(({ id, read }) => ({ id, read }))
const asks = () => stage.asks.filter((ask) => ask.path === INBOX).length
const become = async (name: string | null, theirs: Row[] = []) => {
  who = name
  inbox = theirs
  tellLogin(name ? 'in' : 'out')
  store.set(meAtom, name)
  forgetNotifications()
  if (name) void loadNotifications()
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START })
startEvents()
link(true)

beforeEach(async () => {
  failing = null
  stage.line = null
  stage.holds = /^\/api\/notifications$/
  store.set(viewerUnsureAtom, false)
  await become('ann', [{ id: ASKED, read: false }])
  await openPage('/', { '/': () => null })
  await pass(100)
  assert.deepEqual(rows(), [{ id: ASKED, read: false }])
  stage.asks.length = 0
})
afterEach(async () => {
  leave()
  await become(null)
  await pass(60_000)
})

test('a cancelled friend request leaves an open page and comes back when it is asked again', async () => {
  cancelled()
  await pass(100)
  assert.deepEqual([rows(), store.get(unreadNotificationsAtom), asks()], [[], 0, 0])
  askedAgain({ id: ASKED, read: false })
  await pass(100)
  assert.deepEqual([rows(), store.get(unreadNotificationsAtom), asks()], [[{ id: ASKED, read: false }], 1, 1])
})

test('a request that was seen comes back without a number', async () => {
  cancelled()
  askedAgain({ id: ASKED, read: true })
  await pass(100)
  assert.deepEqual([rows(), store.get(unreadNotificationsAtom)], [[{ id: ASKED, read: true }], 0])
})

test('a page opened between the cancel and the second ask shows it too', async () => {
  await become('ann', [])
  assert.deepEqual(rows(), [])
  askedAgain({ id: ASKED, read: false })
  await pass(100)
  assert.deepEqual(rows(), [{ id: ASKED, read: false }])
})

test('one that comes back while the inbox is read is asked for once more', async () => {
  cancelled()
  void loadNotifications()
  const held = hold()
  await pass(50)
  askedAgain({ id: ASKED, read: false })
  await release(held)
  await pass(100)
  assert.deepEqual([rows(), asks()], [[{ id: ASKED, read: false }], 2])
})

test('a refresh that fails is made again', async () => {
  cancelled()
  failing = down
  askedAgain({ id: ASKED, read: false })
  await pass(100)
  assert.deepEqual(rows(), [])
  failing = null
  await pass(60_000)
  assert.deepEqual(rows(), [{ id: ASKED, read: false }])
})

test('a row that gives its place to an older one shows as that one', async () => {
  cancelled()
  askedAgain({ id: ASKED + 1, read: false })
  await pass(100)
  assert.deepEqual([rows(), store.get(unreadNotificationsAtom), asks()], [[{ id: ASKED + 1, read: false }], 1, 1])
})

test("one of another account's asks for nothing", async () => {
  askedAgain({ id: 77, read: false }, 'cat')
  await pass(1_000)
  assert.deepEqual([rows(), asks()], [[{ id: ASKED, read: false }], 0])
})

for (const to of ['cat', null, 'ann'] as const)
  for (const late of ['lands', 'fails'] as const)
    test(`a refresh that ${late} after ${to ? `signing in as ${to}` : 'signing out'} shows nothing of before`, async () => {
      cancelled()
      if (late === 'fails') failing = down
      const held = hold()
      askedAgain({ id: ASKED, read: false })
      await pass(50)
      assert.equal(asks(), 1)
      failing = null
      const now = to ? [{ id: 500, read: true }] : []
      await become(null)
      if (to) await become(to, now)
      await release(held)
      await pass(60_000)
      assert.deepEqual(rows() ?? [], now)
    })
