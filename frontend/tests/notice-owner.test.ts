import assert from 'node:assert/strict'
import { after, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

type Row = Record<string, unknown>
type Held = { path: string; who: string | null; answer: () => Promise<void>; fail: () => Promise<void> }

const marks = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {} } }),
  localStorage: { getItem: (key: string) => marks.get(key) ?? null, setItem: (key: string, value: string) => void marks.set(key, value), removeItem: (key: string) => void marks.delete(key) },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  __BUILD__: 'b1',
  location: new URL('http://local/'),
  addEventListener() {},
  removeEventListener() {}
})
AbortSignal.timeout = () => new AbortController().signal
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
after(() => mock.timers.reset())

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
Object.assign(globalThis, { SharedWorker: class { port = port } })

const ids: Record<string, string> = { ann: 'id-ann', bea: 'id-bea', bee: 'id-bea' }
let cookie: string | null = null
let rows: Record<string, Row[]> = {}
let holding = new Set<string>()
let down = new Set<string>()
let held: Held[] = []
let asked: string[] = []

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done))
}

const said = (path: string, body: Row): [unknown, number] => {
  if (path === '/api/login') {
    cookie = String(body.name)
    return [{ id: ids[cookie], name: cookie }, 200]
  }
  if (path === '/api/logout') {
    cookie = null
    return [null, 200]
  }
  if (path.endsWith('/rename') || path === '/api/name') {
    cookie = String(body.name ?? body.new)
    return [{ id: ids[cookie], name: cookie, renamed_at: '2026-01-01' }, 200]
  }
  if (path === '/api/me') return [{ id: cookie && ids[cookie], name: cookie, renamed_at: null }, 200]
  if (path === '/api/notifications') return [{ settings: {}, items: rows[ids[cookie ?? ''] ?? ''] ?? [] }, 200]
  return [[], 200]
}

globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://local').pathname
  asked.push(path)
  if (down.has(path)) return Promise.resolve(Response.json({ error: 'down' }, { status: 503 }))
  const who = cookie
  const [body, status] = said(path, typeof init.body === 'string' ? JSON.parse(init.body) : {})
  if (!holding.has(path)) return Promise.resolve(Response.json(body, { status }))
  return new Promise<Response>((done) =>
    held.push({
      path,
      who,
      answer: () => (done(Response.json(body, { status })), settle()),
      fail: () => (done(Response.json({ error: 'down' }, { status: 503 })), settle())
    })
  )
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const inbox = await import('../src/infra/atoms/notification-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { startEvents } = await import('../src/infra/events.ts')
await import('../src/infra/atoms/profile-atoms.ts')
after(() => queryClient.clear())

const reload = () => {
  inbox.forgetNotifications()
  if (store.get(auth.meAtom)) void inbox.loadNotifications()
}
store.sub(auth.meAtom, () => queueMicrotask(reload))
startEvents()
port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })

const hear = async (frame: Row) => {
  port.onmessage?.({ data: { kind: 'frame', frame } })
  await settle()
}
const linkIs = (name: string | null) => hear({ type: 'me', name, presence: 'online', status: 'online' })
let last = 0
const row = (more: Row = {}): Row => ({ id: ++last, kind: 'mention', name: 'cat', actor: 'id-cat', verified: true, avatar: null, at: last, read: false, text: `words ${last}`, session: null, channel: `club/room${last}`, ...more })
const notice = (to: string | null, more: Row = {}) => ({ type: 'notification', ...row(more), ...(to && { to, to_id: ids[to] }) })
const shown = () => store.get(inbox.notificationsAtom)?.map((n) => n.id)
const next = (path: string) => {
  const at = held.findIndex((one) => one.path === path)
  assert.ok(at >= 0, `nothing waits for ${path}`)
  return held.splice(at, 1)[0]!
}
const enter = async (name: string) => {
  assert.equal(await auth.login(name, 'pw'), true)
  await settle()
}

beforeEach(async () => {
  holding = new Set()
  for (const one of held.splice(0)) await one.answer()
  down = new Set()
  rows = {}
  if (store.get(auth.meAtom)) await auth.logout()
  await linkIs(null)
  await settle()
  asked = []
})

for (const [what, answer] of [['known', 'at once'], ['still asked for', 'late'], ['refused', 'never']] as const)
  test(`bea signs in after ann, her id is ${what}: only her own notices are shown`, async () => {
    await enter('ann')
    await linkIs('ann')
    await auth.logout()
    if (answer === 'late') holding.add('/api/me')
    if (answer === 'never') down.add('/api/me')
    await enter('bea')
    assert.deepEqual(shown(), [])
    await hear(notice('ann'))
    assert.deepEqual(shown(), [])
    await linkIs('bea')
    const own = notice('bea')
    await hear(own)
    assert.deepEqual(shown(), [own.id])
    if (answer === 'late') await next('/api/me').answer()
    await hear(notice('ann'))
    assert.deepEqual(shown(), [own.id])
  })

test('a friend request for ann does not ask for the requests of bea again', async () => {
  await enter('bea')
  queryClient.setQueryData(['board-asks', 'bea'], [])
  const stale = () => queryClient.getQueryState(['board-asks', 'bea'])?.isInvalidated
  await hear(notice('ann', { kind: 'friend_ask', channel: undefined }))
  assert.equal(stale(), false)
  await hear(notice('bea', { kind: 'friend_ask', channel: undefined }))
  assert.equal(stale(), true)
})

test('a follow for ann does not ask for the friends of bea again', async () => {
  await enter('bea')
  const asks = async (frame: Row) => {
    asked = []
    await hear(frame)
    mock.timers.tick(5_000)
    await settle()
    return asked.filter((path) => path === '/api/following').length
  }
  assert.equal(await asks(notice('ann', { kind: 'follow', channel: undefined })), 0)
  assert.equal(await asks(notice('bea', { kind: 'follow', channel: undefined })), 1)
})

for (const end of ['answer', 'fail'] as const)
  test(`a notice for ann heard while the list of bea is asked for never lands, the list ${end}s`, async () => {
    await enter('ann')
    await linkIs('ann')
    await auth.logout()
    holding.add('/api/notifications')
    const kept = row()
    rows['id-bea'] = [kept]
    await enter('bea')
    await hear(notice('ann'))
    const own = notice('bea')
    await hear(own)
    await next('/api/notifications')[end]()
    assert.deepEqual(shown(), end === 'answer' ? [own.id, kept.id] : undefined)
    holding.clear()
    rows['id-bea'] = [row({ ...own, type: undefined }), kept]
    await inbox.loadNotifications()
    assert.deepEqual(shown(), [own.id, kept.id])
  })

test('signed out nothing is shown, and ann back in sees her own again', async () => {
  await enter('ann')
  await auth.logout()
  await settle()
  await hear(notice('ann'))
  assert.equal(shown(), undefined)
  await enter('ann')
  const own = notice('ann')
  await hear(own)
  assert.deepEqual(shown(), [own.id])
})

test('a rename keeps the notices sent under either name', async () => {
  await enter('bea')
  const early = { ...notice('bea'), to: 'bee' }
  await hear(early)
  assert.deepEqual(shown(), [early.id])
  rows['id-bea'] = [row({ id: early.id })]
  cookie = 'bee'
  await hear({ type: 'renamed', name: 'bea', to: 'bee' })
  assert.equal(store.get(auth.meAtom), 'bee')
  const late = { ...notice('bea'), to: 'bea' }
  await hear(late)
  assert.deepEqual(shown(), [late.id, early.id])
})

test('a frame that names nobody is shown when the connection is this account', async () => {
  await enter('bea')
  await linkIs('bea')
  asked = []
  const first = notice(null)
  await hear(first)
  cookie = 'bee'
  rows['id-bea'] = [row({ id: first.id })]
  await hear({ type: 'renamed', name: 'bea', to: 'bee' })
  const second = notice(null)
  await hear(second)
  assert.deepEqual(shown(), [second.id, first.id])
})

test('a frame that names nobody waits for the connection to be this account, then the list is asked for', async () => {
  await enter('ann')
  await linkIs('ann')
  await auth.logout()
  await enter('bea')
  asked = []
  await hear(notice(null))
  assert.deepEqual(shown(), [])
  const missed = row()
  rows['id-bea'] = [missed]
  await linkIs('bea')
  assert.deepEqual(shown(), [missed.id])
  assert.equal(asked.filter((path) => path === '/api/notifications').length, 1)
  await linkIs('bea')
  assert.equal(asked.filter((path) => path === '/api/notifications').length, 1)
})
