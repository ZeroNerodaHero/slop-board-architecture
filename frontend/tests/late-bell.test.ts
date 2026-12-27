import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, pass, says, setStage, stage } from './fake-page.ts'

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
const { closeNotifications, forgetNotifications, loadNotifications, notificationsOpenAtom, openNotificationsOver, toggleNotifications, unreadNotificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { stackOrder } = await import('../src/infra/window-stack.ts')
const { Notifications } = await import('../src/shared-components/Notifications.tsx')

stage.answer = (path) =>
  path === '/api/notifications'
    ? says(200, { settings: {}, items: [{ id: 7, kind: 'follow', name: 'bob', actor: 'id-bob', verified: true, avatar: null, at: 1, read: false, text: '', session: null, channel: null }] })
    : says(200, {})
const reads = () => stage.asks.filter((ask) => ask.path === '/api/notifications/read').length
const now = () => [store.get(notificationsOpenAtom), shown, store.get(unreadNotificationsAtom), reads()]

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })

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
