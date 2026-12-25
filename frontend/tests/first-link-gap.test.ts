import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const page = /\?page=\d+$/.exec(context.parentURL ?? '')?.[0]
    return page && found.url.includes('/src/') && !found.url.includes('?') ? { ...found, url: found.url + page } : found
  }
})

type Row = Record<string, unknown>
interface Ask { path: string; who: string | null; answer: () => Promise<void>; answerNow: () => Promise<void>; fail: () => Promise<void> }

Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {} } }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  __BUILD__: 'b1',
  location: new URL('http://local/'),
  addEventListener() {},
  removeEventListener() {}
})
AbortSignal.timeout = () => new AbortController().signal
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
after(() => mock.timers.reset())

let port: { onmessage: ((e: { data: object }) => void) | null; start: () => void; close: () => void; postMessage: () => void }
Object.assign(globalThis, {
  SharedWorker: class {
    port = port
  }
})

let who: string | null = 'ann'
let hold = false
let asks: Ask[] = []
let seen: string[] = []
let marks: number[] = []
let lines: Row[] = []
let notes: (Row & { owner: string })[] = []
let readTo: Record<string, number> = {}

const mine = (name: string) => lines.filter((l) => l.to === name || l.from === name)
const answerTo = (path: string, name: string): unknown => {
  if (path === '/api/notifications') return { settings: {}, items: notes.filter((n) => n.owner === name).toReversed() }
  if (path === '/api/dms')
    return [...new Set(mine(name).map((l) => String(l.from === name ? l.to : l.from)))].map((peer) => {
      const between = mine(name).filter((l) => l.from === peer || l.to === peer)
      return { id: `id-${peer}`, name: peer, avatar: null, verified: true, bio: '', presence: 'online', last: between.at(-1), unread: between.filter((l) => l.from === peer && Number(l.id) > (readTo[name] ?? 0)).length }
    })
  const peer = /^\/api\/dm\/(\w+)$/.exec(path)?.[1]
  if (peer) return { name: peer, friends: true, lines: mine(name).filter((l) => l.from === peer || l.to === peer) }
  return []
}

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done))
}

globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://local').pathname
  if ((init.method ?? 'GET') !== 'GET') {
    if (path.endsWith('/read')) marks.push((JSON.parse(String(init.body)) as { id: number }).id)
    return Promise.resolve(new Response(null, { status: 204 }))
  }
  seen.push(path)
  const asker = who ?? ''
  const said = JSON.stringify(answerTo(path, asker))
  if (!hold) return Promise.resolve(new Response(said))
  return new Promise<Response>((done) =>
    asks.push({
      path,
      who,
      answer: () => (done(new Response(said)), settle()),
      answerNow: () => (done(new Response(JSON.stringify(answerTo(path, asker)))), settle()),
      fail: () => (done(new Response('{"error":"down"}', { status: 503 })), settle())
    })
  )
}) as typeof fetch

let pages = 0
async function newPage() {
  const v = `?page=${++pages}`
  port = { onmessage: null, start() {}, close() {}, postMessage() {} }
  const wire = port
  const { store } = (await import(`../src/infra/store.ts${v}`)) as typeof import('../src/infra/store.ts')
  const { meAtom } = (await import(`../src/infra/atoms/auth-atoms.ts${v}`)) as typeof import('../src/infra/atoms/auth-atoms.ts')
  const dms = (await import(`../src/infra/atoms/dm-atoms.ts${v}`)) as typeof import('../src/infra/atoms/dm-atoms.ts')
  const inbox = (await import(`../src/infra/atoms/notification-atoms.ts${v}`)) as typeof import('../src/infra/atoms/notification-atoms.ts')
  const { queryClient } = (await import(`../src/infra/query-client.ts${v}`)) as typeof import('../src/infra/query-client.ts')
  const { startEvents } = (await import(`../src/infra/events.ts${v}`)) as typeof import('../src/infra/events.ts')
  const thread = () => store.get(dms.dmThreadsAtom).bob
  return {
    dms,
    queryClient,
    thread,
    start: startEvents,
    be: async (name: string | null) => {
      who = name
      store.set(meAtom, name)
      dms.closeAllDms()
      inbox.forgetNotifications()
      if (name) {
        void dms.loadDms()
        void inbox.loadNotifications()
      }
      await settle()
    },
    link: async (up = true) => {
      wire.onmessage?.({ data: { kind: 'phase', phase: up ? 'open' : 'closed' } })
      await settle()
    },
    resume: async () => {
      wire.onmessage?.({ data: { kind: 'cut' } })
      wire.onmessage?.({ data: { kind: 'resumed' } })
      await settle()
    },
    hear: async (frame: Row) => {
      wire.onmessage?.({ data: { kind: 'frame', frame } })
      await settle()
    },
    unread: (name = 'bob') => store.get(dms.dmsAtom).find((d) => d.name === name)?.unread,
    badge: () => store.get(inbox.unreadNotificationsAtom),
    rows: () => store.get(inbox.notificationsAtom)?.map((n) => n.id),
    chats: () => store.get(dms.dmsAtom).map((d) => d.name),
    said: () => thread()?.lines.map((l) => l.id)
  }
}

let ids = 0
const say = (from = 'bob', to = 'ann'): Row => {
  const id = ++ids
  const line = { id, from, to, text: `line ${id}`, at: id, images: [], reply: null }
  lines.push(line)
  return { type: 'dm', ...line }
}
const note = (kind = 'follow', name = 'cat', owner = 'ann'): Row => {
  const id = ++ids
  const row = { id, kind, name, actor: `id-${name}`, verified: true, avatar: null, at: id, read: false, text: 'x', session: null, channel: null }
  notes.push({ ...row, owner })
  return { type: 'notification', ...row, channel: undefined }
}
const count = (path: string) => seen.filter((p) => p === path).length
const lists = () => [count('/api/dms'), count('/api/notifications')]
const next = (path: string) => {
  const at = asks.findIndex((a) => a.path === path)
  assert.ok(at >= 0, `nothing asked ${path}`)
  return asks.splice(at, 1)[0]!
}

beforeEach(() => {
  who = 'ann'
  hold = false
  asks = []
  seen = []
  marks = []
  lines = []
  notes = []
  readTo = {}
})

test('a message and a follow that arrive before the first connection are shown and counted', async () => {
  const page = await newPage()
  page.start()
  say()
  await page.be('ann')
  assert.deepEqual([page.unread(), page.badge()], [1, 0])
  say()
  say('eve')
  note()
  await page.link()
  assert.deepEqual([page.unread(), page.unread('eve'), page.badge()], [2, 1, 1])
})

test('an open chat shows a line that arrived before the first connection', async () => {
  const page = await newPage()
  page.start()
  say()
  await page.be('ann')
  page.dms.openDmWith('bob')
  await settle()
  assert.deepEqual(page.said(), [1].map((n) => n + ids - 1))
  say()
  await page.link()
  assert.equal(page.said()?.length, 2)
  assert.equal(count('/api/dm/bob'), 2)
})

test('lists still on their way when the page connects are shown, then asked once more, never two at a time', async () => {
  const page = await newPage()
  page.start()
  hold = true
  say()
  await page.be('ann')
  assert.deepEqual(lists(), [1, 1])
  say()
  note()
  await page.link()
  assert.deepEqual(lists(), [1, 1])
  await next('/api/dms').answer()
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge()], [1, 0])
  assert.deepEqual(lists(), [2, 2])
  await next('/api/dms').answer()
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge()], [2, 1])
  assert.deepEqual(lists(), [2, 2])
})

test('lists asked for after the page connected are not asked for again', async () => {
  const page = await newPage()
  page.start()
  say()
  await page.link()
  await page.be('ann')
  await settle()
  assert.deepEqual(lists(), [1, 1])
  assert.equal(page.unread(), 1)
})

test('a first list that fails while the page connects is asked for again', async () => {
  const page = await newPage()
  page.start()
  hold = true
  say()
  note()
  await page.be('ann')
  await page.link()
  await next('/api/dms').fail()
  await next('/api/notifications').fail()
  await next('/api/dms').answer()
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge()], [1, 1])
})

test('a reconnect asks for each list once', async () => {
  const page = await newPage()
  page.start()
  await page.be('ann')
  await page.link()
  assert.deepEqual(lists(), [2, 2])
  await page.link(false)
  say()
  note()
  await page.link()
  assert.deepEqual(lists(), [3, 3])
  assert.deepEqual([page.unread(), page.badge()], [1, 1])
})

test('an older answer never takes away what was heard since', async () => {
  const page = await newPage()
  page.start()
  say()
  note()
  await page.be('ann')
  hold = true
  await page.link()
  await page.hear(say())
  await page.hear(note('follow', 'eve'))
  assert.deepEqual([page.unread(), page.badge()], [2, 2])
  await next('/api/dms').answer()
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge()], [2, 2])
  assert.equal(asks.length, 0)
})

test('a failed extra ask leaves the lists as they were', async () => {
  const page = await newPage()
  page.start()
  say()
  note()
  await page.be('ann')
  hold = true
  await page.link()
  await next('/api/dms').fail()
  await next('/api/notifications').fail()
  assert.deepEqual([page.unread(), page.badge()], [1, 1])
  assert.equal(asks.length, 0)
})

test('a chat read while the extra ask runs stays read', async () => {
  const page = await newPage()
  page.start()
  const line = say()
  note('dm', 'bob')
  await page.be('ann')
  assert.deepEqual([page.unread(), page.badge()], [1, 1])
  hold = true
  await page.link()
  readTo.ann = Number(line.id)
  notes[0]!.read = true
  await page.hear({ type: 'dm_read', name: 'ann', peer: 'bob', peer_id: 'id-bob', id: line.id })
  assert.deepEqual([page.unread(), page.badge()], [0, 0])
  await next('/api/dms').answer()
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge()], [0, 0])
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge()], [0, 0])
  assert.equal(asks.length, 0)
})

test('a friend request that arrives before the first connection refreshes the requests', async () => {
  const page = await newPage()
  page.start()
  await page.be('ann')
  page.queryClient.setQueryData(['board-asks', 'ann'], [])
  note('friend_ask', 'eve')
  await page.link()
  assert.equal(page.queryClient.getQueryState(['board-asks', 'ann'])?.isInvalidated, true)
})

test('an empty open chat does not go back to loading when the page connects', async () => {
  const page = await newPage()
  page.start()
  await page.be('ann')
  page.dms.openDmWith('bob')
  await settle()
  assert.equal(page.thread()?.loaded, true)
  hold = true
  say()
  await page.link()
  assert.equal(page.thread()?.loaded, true)
  await next('/api/dm/bob').answer()
  assert.equal(page.said()?.length, 1)
})

const WAYS: Record<string, [() => ReturnType<typeof newPage>, (page: Awaited<ReturnType<typeof newPage>>) => Promise<void>]> = {
  'the page connects': [async () => {
    const page = await newPage()
    page.start()
    return page
  }, (page) => page.link()],
  'the link becomes this login': [() => guest(), (page) => page.hear(linkIs('ann'))]
}
for (const [when, [fresh, connect]] of Object.entries(WAYS)) {
  const emptyOpen = async () => {
    const page = await fresh()
    await page.be('ann')
    page.dms.dmsShown()
    page.dms.openDmWith('bob')
    await settle()
    hold = true
    const missed = [say(), say(), say()].map((line) => Number(line.id))
    await connect(page)
    return { page, missed }
  }

  test(`an empty open chat asked again when ${when} marks nothing read before its lines are here`, async () => {
    const { page, missed } = await emptyOpen()
    await next('/api/dms').answer()
    const live = say()
    await page.hear(live)
    assert.deepEqual([page.said(), marks, page.unread(), page.thread()?.loaded], [[live.id], [], 4, false])
    await next('/api/dm/bob').answerNow()
    assert.deepEqual([page.said(), marks, page.unread()], [[...missed, live.id], [live.id], 0])
  })

  for (const heard of [true, false])
    test(`an empty open chat that fails to load again when ${when} ${heard ? 'under a new line ' : ''}says so, marks nothing and loads at the next opening`, async () => {
      const { page, missed } = await emptyOpen()
      await next('/api/dms').answer()
      const live = heard ? say() : null
      if (live) await page.hear(live)
      await next('/api/dm/bob').fail()
      const all = [...missed, ...(live ? [Number(live.id)] : [])]
      const { loaded, drawn, failed } = page.thread()!
      assert.deepEqual([loaded, !!drawn, failed, marks, page.unread()], [false, false, true, [], all.length])
      page.dms.hideDms()
      page.dms.openDmWith('bob')
      await settle()
      await next('/api/dm/bob').answer()
      assert.deepEqual([page.said(), marks, page.unread()], [all, [all.at(-1)], 0])
    })
}

for (const to of ['cat', null, 'ann'] as const)
  test(`ann's extra ask never lands after ${to ? `signing in as ${to}` : 'signing out'}`, async () => {
    for (const late of ['answer', 'fail'] as const) {
      const page = await newPage()
      page.start()
      lines = []
      notes = []
      seen = []
      asks = []
      hold = false
      say()
      note()
      await page.be('ann')
      page.dms.openDmWith('bob')
      await settle()
      hold = true
      say('eve')
      note()
      await page.link()
      const old = asks.splice(0)
      assert.deepEqual(old.map((a) => a.path).sort(), ['/api/dm/bob', '/api/dms', '/api/notifications'])
      if (to === 'ann') await page.be(null)
      lines = []
      notes = []
      await page.be(to)
      const fresh = asks.splice(0)
      for (const ask of old) await ask[late]()
      assert.deepEqual([page.chats(), page.rows(), page.badge(), page.thread()], [[], undefined, 0, undefined])
      for (const ask of fresh) await ask.answer()
      assert.deepEqual([page.chats(), page.rows() ?? [], page.badge()], [[], [], 0])
      assert.equal(asks.length, 0)
    }
  })

test('lists on their way for ann are not asked for again once cat is signed in', async () => {
  const page = await newPage()
  page.start()
  hold = true
  say()
  note()
  await page.be('ann')
  await page.link()
  const old = asks.splice(0)
  await page.be('cat')
  for (const ask of old) await ask.answer()
  assert.deepEqual([page.chats(), page.rows()], [[], undefined])
  assert.deepEqual(asks.map((a) => [a.path, a.who]), [['/api/dms', 'cat'], ['/api/notifications', 'cat']])
})

const linkIs = (name: string | null) => ({ type: 'me', name, presence: 'online', status: 'online' })
const guest = async () => {
  const page = await newPage()
  page.start()
  await page.be(null)
  await page.link()
  await page.hear(linkIs(null))
  return page
}

test('a message and a notice saved after a login read its lists, before the link is that login, are shown', async () => {
  const page = await guest()
  await page.be('ann')
  assert.deepEqual([page.unread(), page.badge(), ...lists()], [undefined, 0, 1, 1])
  say()
  note()
  await page.hear(linkIs('ann'))
  assert.deepEqual([page.unread(), page.badge(), ...lists()], [1, 1, 2, 2])
})

test('lists still on their way when the link becomes this login are asked for once more', async () => {
  const page = await guest()
  hold = true
  await page.be('ann')
  say()
  note()
  await page.hear(linkIs('ann'))
  assert.deepEqual(lists(), [1, 1])
  await next('/api/dms').answer()
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge(), ...lists()], [undefined, 0, 2, 2])
  await next('/api/dms').answer()
  await next('/api/notifications').answer()
  assert.deepEqual([page.unread(), page.badge(), ...lists()], [1, 1, 2, 2])
  assert.equal(asks.length, 0)
})

test('a line saved before the link is this login shows in the open chat', async () => {
  const page = await guest()
  say()
  await page.be('ann')
  page.dms.openDmWith('bob')
  await settle()
  assert.equal(page.said()?.length, 1)
  say()
  await page.hear(linkIs('ann'))
  assert.equal(page.said()?.length, 2)
  assert.equal(count('/api/dm/bob'), 2)
})

test('an empty open chat does not go back to loading when the link becomes this login', async () => {
  const page = await guest()
  await page.be('ann')
  page.dms.openDmWith('bob')
  await settle()
  hold = true
  say()
  await page.hear(linkIs('ann'))
  assert.equal(page.thread()?.loaded, true)
  await next('/api/dm/bob').answer()
  assert.equal(page.said()?.length, 1)
})

test('the link saying again whose it is asks for nothing', async () => {
  const page = await guest()
  await page.be('ann')
  await page.hear(linkIs('ann'))
  seen = []
  await page.hear({ ...linkIs('ann'), status: 'dnd' })
  await page.hear(linkIs('ann'))
  assert.deepEqual(seen, [])
})

test('a page opened signed in, or back after a cut, asks for nothing more when the link says whose it is', async () => {
  const page = await newPage()
  page.start()
  await page.link()
  await page.be('ann')
  await page.hear(linkIs('ann'))
  assert.deepEqual(lists(), [1, 1])
  await page.link(false)
  await page.link()
  assert.deepEqual(lists(), [2, 2])
  await page.hear(linkIs('ann'))
  assert.deepEqual(lists(), [2, 2])
})

test('a login while the link comes back from a short cut asks once more, not twice', async () => {
  const page = await guest()
  await page.be('ann')
  await page.resume()
  assert.deepEqual(lists(), [2, 2])
  await page.hear(linkIs('ann'))
  assert.deepEqual(lists(), [2, 2])
})

test('a link that comes back as nobody and then becomes this login is made up for', async () => {
  const page = await guest()
  await page.be('ann')
  await page.resume()
  await page.hear(linkIs(null))
  say()
  note()
  await page.hear(linkIs('ann'))
  assert.deepEqual([page.unread(), page.badge(), ...lists()], [1, 1, 3, 3])
})

test('a new name is not a new login, and a real change after it still counts', async () => {
  const page = await guest()
  await page.be('ann')
  await page.hear(linkIs('ann'))
  await page.hear({ type: 'renamed', name: 'ann', to: 'amy' })
  await page.be('amy')
  seen = []
  await page.hear(linkIs('amy'))
  assert.deepEqual(seen, [])
  await page.hear(linkIs(null))
  await page.hear(linkIs('amy'))
  assert.deepEqual(lists(), [1, 1])
})

test('a failed extra ask after a login leaves the lists as they were', async () => {
  const page = await guest()
  say()
  note()
  await page.be('ann')
  hold = true
  await page.hear(linkIs('ann'))
  await next('/api/dms').fail()
  await next('/api/notifications').fail()
  assert.deepEqual([page.unread(), page.badge()], [1, 1])
  assert.equal(asks.length, 0)
})

test('the link of another login asks for nothing here', async () => {
  const page = await guest()
  await page.be('ann')
  seen = []
  await page.hear(linkIs('cat'))
  await page.hear(linkIs(null))
  assert.deepEqual(seen, [])
})

for (const to of ['cat', null, 'ann'] as const)
  for (const late of ['answer', 'fail'] as const)
    test(`ann's ask made when the link became hers never lands after ${to ? `signing in as ${to}` : 'signing out'}, it ends with ${late}`, async () => {
      const page = await guest()
      say()
      note()
      await page.be('ann')
      page.dms.openDmWith('bob')
      await settle()
      hold = true
      say('eve')
      note()
      await page.hear(linkIs('ann'))
      const old = asks.splice(0)
      assert.deepEqual(old.map((a) => a.path).sort(), ['/api/dm/bob', '/api/dms', '/api/notifications'])
      if (to === 'ann') await page.be(null)
      lines = []
      notes = []
      await page.be(to)
      const fresh = asks.splice(0)
      await page.hear(linkIs(to))
      for (const ask of old) await ask[late]()
      assert.deepEqual([page.chats(), page.rows(), page.badge(), page.thread()], [[], undefined, 0, undefined])
      if (to) {
        say('dan', to)
        note('follow', 'dan', to)
      }
      for (const ask of fresh) await ask.answer()
      const again = asks.splice(0)
      assert.deepEqual(again.map((a) => a.who), to === 'cat' ? ['cat', 'cat'] : [])
      for (const ask of again) await ask.answer()
      assert.deepEqual([page.chats(), page.rows()?.length ?? 0], to === 'cat' ? [['dan'], 1] : [[], 0])
      assert.equal(asks.length, 0)
    })
