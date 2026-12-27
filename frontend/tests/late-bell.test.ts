import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { event, leave, openPage, pass, says, setStage, stage } from './fake-page.ts'

await setStage([], '/', /\/shared-components\/Notifications\.tsx$/)

const page = document as unknown as { createElement: (name: string) => Record<string, unknown>; querySelector: (what: string) => object | null }
const plain = page.createElement
let shown = 0
let modal = false
page.createElement = (name) => {
  const node = plain(name)
  return Object.assign(node, {
    show: () => {
      shown += 1
      node.open = true
    }
  })
}
page.querySelector = (what) => (modal && what === 'dialog:modal' ? {} : null)

const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeNotifications, forgetNotifications, loadNotifications, notificationsAtom, notificationsOpenAtom, openNotificationsOver, toggleNotifications, unreadNotificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { stackOrder } = await import('../src/infra/window-stack.ts')
const { Notifications } = await import('../src/shared-components/Notifications.tsx')

stage.answer = (path) =>
  path === '/api/notifications'
    ? says(200, { settings: {}, items: [{ id: 7, kind: 'follow', name: 'bob', actor: 'id-bob', verified: true, avatar: null, at: 1, read: false, text: '', session: null, channel: null }] })
    : says(200, path === '/api/following' ? [] : {})
const reads = () => stage.asks.filter((ask) => ask.path === '/api/notifications/read').length
const arrives = (id: number) => event({ kind: 'frame', frame: { type: 'notification', to: 'ann', id, kind: 'follow', name: 'cat', actor: 'id-cat', verified: true, avatar: null, at: id, text: '', session: null, channel: null } })
const unread = () => store.get(notificationsAtom)?.flatMap((n) => (n.read ? [] : [n.id]))
const now = () => [store.get(notificationsOpenAtom), shown, store.get(unreadNotificationsAtom), reads()]

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()

beforeEach(async () => {
  shown = 0
  modal = false
  store.set(meAtom, 'ann')
  void loadNotifications()
  await pass(50)
  stage.asks.length = 0
})
afterEach(async () => {
  leave()
  closeNotifications()
  store.set(meAtom, null)
  forgetNotifications()
  await pass(50)
})

test('the bell opens its panel and what is new counts as read', async () => {
  toggleNotifications()
  await openPage('/', { '/': Notifications })
  assert.deepEqual(now(), [true, 1, 0, 1])
})

test('a panel that comes after a window has opened stays away, and what is new stays new', async () => {
  toggleNotifications()
  modal = true
  await openPage('/', { '/': Notifications })
  assert.deepEqual(now(), [false, 0, 1, 0])
  assert.deepEqual(stackOrder(), [])
  modal = false
  toggleNotifications()
  await pass(50)
  assert.deepEqual(now(), [true, 1, 0, 1])
})

test('a panel opened from the account page still comes', async () => {
  openNotificationsOver('drawer-notifications')
  modal = true
  await openPage('/', { '/': Notifications })
  assert.deepEqual(now(), [true, 1, 0, 1])
})

test('a line that arrives after the bell was pressed stays new when its late panel stays away', async () => {
  toggleNotifications()
  modal = true
  arrives(8)
  assert.deepEqual([now(), unread()], [[true, 0, 2, 0], [8, 7]])
  await openPage('/', { '/': Notifications })
  assert.deepEqual([now(), unread()], [[false, 0, 2, 0], [8, 7]])
})

test('a line that arrives between two presses of the bell stays new when no panel was drawn', async () => {
  toggleNotifications()
  arrives(8)
  toggleNotifications()
  await openPage('/', { '/': Notifications })
  assert.deepEqual([now(), unread()], [[false, 0, 2, 0], [8, 7]])
})

test('a line that arrives before the late panel is read once, when the panel is drawn', async () => {
  toggleNotifications()
  arrives(8)
  assert.deepEqual([now(), unread()], [[true, 0, 2, 0], [8, 7]])
  await openPage('/', { '/': Notifications })
  assert.deepEqual([now(), unread()], [[true, 1, 0, 1], []])
})

test('a line that arrives in a drawn panel is read at once, with one ask', async () => {
  toggleNotifications()
  await openPage('/', { '/': Notifications })
  arrives(8)
  assert.deepEqual([now(), unread()], [[true, 1, 0, 2], []])
  await pass(5000)
  assert.deepEqual([now(), unread()], [[true, 1, 0, 2], []])
})

test('a line that arrives in a drawn panel after a lost mark asks no second time', async () => {
  const answer = stage.answer
  stage.answer = (path, search) => (path === '/api/notifications/read' ? says(503, {}) : answer(path, search))
  toggleNotifications()
  await openPage('/', { '/': Notifications })
  arrives(8)
  await pass(5000)
  assert.equal(reads(), 1)
  stage.answer = answer
})
