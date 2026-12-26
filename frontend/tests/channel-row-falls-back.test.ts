import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { event, hold, leave, link, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage([], '/', /\/nothing\.tsx$/)

const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { groupUnreadAtom } = await import('../src/infra/atoms/unread-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')

const INBOX = '/api/notifications'
const START = 1_800_000_000_000
const ROOM = 'beach/general'

type Row = { id: number; text: string; read: boolean; sealed?: boolean }
let inbox: Row[] = []
const words = ({ text, sealed }: Row) => ({ kind: 'chat', name: 'bob', actor: 'id-bob', verified: true, avatar: null, at: START, text, session: null, channel: ROOM, sealed })
stage.answer = (path) => {
  if (path === '/api/me') return says(200, { name: 'ann', account: true })
  if (path === INBOX) return says(200, { settings: {}, items: inbox.map((row) => ({ ...words(row), id: row.id, read: row.read })) })
  return says(200, path === '/api/anon-requests' ? { requests: [] } : path === '/api/dms' || path === '/api/following' ? [] : {})
}
const frame = (type: string, more: object) => event({ kind: 'frame', frame: { type, ...more } })
const fallsBack = (row: Row, name = 'ann') => {
  inbox = [row, ...inbox.filter(({ id }) => id !== row.id)]
  frame('notify_back', { name, id: row.id, row: words(row) })
}
const rows = () => store.get(notificationsAtom)?.map(({ id, text, read }) => [id, text, read])
const number = () => store.get(groupUnreadAtom).get('beach') ?? 0
const asks = () => stage.asks.filter((ask) => ask.path === INBOX).length
const start = async (theirs: Row[]) => {
  inbox = theirs
  forgetNotifications()
  void loadNotifications()
  await pass(100)
  stage.asks.length = 0
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START })
startEvents()
link(true)

beforeEach(async () => {
  stage.holds = /^\/api\/notifications$/
  store.set(viewerUnsureAtom, false)
  tellLogin('in')
  store.set(meAtom, 'ann')
  await openPage('/', { '/': () => null })
  await start([
    { id: 9, text: 'elsewhere', read: true },
    { id: 7, text: 'newest', read: false }
  ])
})
afterEach(async () => {
  leave()
  tellLogin('out')
  store.set(meAtom, null)
  forgetNotifications()
  await pass(60_000)
})

test('a channel row takes the older words in its place, still unread, without asking the api', async () => {
  const seen: number[] = []
  const stop = store.sub(notificationsAtom, () => seen.push(number()))
  fallsBack({ id: 7, text: 'older', read: false })
  await pass(100)
  stop()
  assert.deepEqual([rows(), number(), asks(), seen], [[[9, 'elsewhere', true], [7, 'older', false]], 1, 0, [1]])
})

test('a row this page has read stays read', async () => {
  await start([{ id: 7, text: 'newest', read: true }])
  fallsBack({ id: 7, text: 'older', read: false })
  await pass(100)
  assert.deepEqual([rows(), number()], [[[7, 'older', true]], 0])
})

test('a locked message comes back without words, and a plain one after it with them', async () => {
  fallsBack({ id: 7, text: '', read: false, sealed: true })
  await pass(100)
  const locked = rows()?.[1]
  fallsBack({ id: 7, text: 'plain', read: false })
  await pass(100)
  assert.deepEqual([locked, rows()?.[1], store.get(notificationsAtom)?.[1].sealed], [[7, 'new private message', false], [7, 'plain', false], undefined])
})

test('a row that a newer message has replaced is not put next to it', async () => {
  frame('notification', { to: 'ann', id: 10, ...words({ id: 10, text: 'newer', read: false }) })
  inbox = [{ id: 10, text: 'newer', read: false }]
  frame('notify_back', { name: 'ann', id: 7, row: words({ id: 7, text: 'older', read: false }) })
  await pass(100)
  assert.deepEqual([rows(), number()], [[[10, 'newer', false]], 1])
})

test('one that falls back while the inbox is read is asked for once more', async () => {
  const held = hold()
  void loadNotifications()
  await pass(50)
  fallsBack({ id: 7, text: 'older', read: false })
  await release(held)
  await pass(100)
  assert.deepEqual([rows()?.find(([id]) => id === 7), asks()], [[7, 'older', false], 2])
})

test("one of another account's changes nothing", async () => {
  frame('notify_back', { name: 'cat', id: 7, row: words({ id: 7, text: 'older', read: false }) })
  await pass(1_000)
  assert.deepEqual([rows()?.[1], asks()], [[7, 'newest', false], 0])
})
