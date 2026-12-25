import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, FAILURES, focus, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

const { useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmsAtom, loadDms } = await import('../src/infra/atoms/dm-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom, notificationsFailedAtom, unreadNotificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { loadMyProfile, myAvatarVersionAtom, pickMyAvatar, profileBioAtom, saveMyBio } = await import('../src/infra/atoms/profile-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { useAsks } = await import('../src/infra/use-asks.ts')

const DMS = '/api/dms'
const NOTES = '/api/notifications'
const ASKS = '/api/anon-requests'
const LISTS = [DMS, NOTES, ASKS]
const mineOf = (name: string) => `/api/users/${name}`
const PRIVATE = /^\/api\/(dms|notifications|anon-requests|users\/\w+)$/

let who: string | null = 'ann'
let failing: (path: string) => (() => Response) | null = () => null
let bio = 'words'
let avatar = 7
let seenAsks: string[] | undefined
let inbox: object[] | null = null
const note = (id: number, name: string) => ({ id, kind: 'follow', name, actor: `id-${name}`, verified: true, avatar: null, at: id, read: false, text: '', session: null, channel: null })
const line = (id: number, from: string) => ({ id, from, to: who, text: `line ${id}`, at: id, images: [], reply: null })
const chat = (name: string, id: number) => ({ id: `id-${name}`, name, avatar: null, verified: true, bio: '', presence: 'online', last: line(id, name), unread: 1 })
stage.answer = (path) => {
  const fails = failing(path)
  if (fails) return fails
  if (path === DMS) return says(200, who ? [chat(`${who}pal`, 1)] : [])
  if (path === NOTES) return says(200, { settings: {}, items: inbox ?? (who ? [note(1, `${who}fan`)] : []) })
  if (path === '/api/following') return says(200, [])
  if (path === ASKS) return says(200, { requests: [{ id: `ask-${who}`, board: 'tech', slug: 'a', postId: 1, status: 'pending', incoming: true }] })
  if (path.endsWith('/avatar/use')) return says(200, { avatar, custom_avatar: avatar })
  if (path.endsWith('/avatar')) return says(200, { avatar })
  if (path.startsWith('/api/users/')) return says(200, { name: who, bio, avatar })
  return says(200, {})
}
const Asks = () => {
  const asks = useAsks().data
  useLayoutEffect(() => void (seenAsks = asks?.requests.map((ask) => ask.id)), [asks])
  return null
}
const count = (path: string) => stage.asks.filter((ask) => ask.path === path).length
const counts = () => [...LISTS, mineOf('ann')].map(count)
const shown = () => ({
  chats: store.get(dmsAtom).map((d) => `${d.name} ${d.unread}`),
  notes: store.get(notificationsAtom)?.map((n) => n.name),
  bell: store.get(unreadNotificationsAtom),
  asks: seenAsks,
  picture: store.get(myAvatarVersionAtom)
})
const NOTHING = { chats: [], notes: undefined, bell: 0, asks: undefined, picture: null }
const full = (name: string) => ({ chats: [`${name}pal 1`], notes: [`${name}fan`], bell: 1, asks: [`ask-${name}`], picture: 7 })
const rows = () => store.get(notificationsAtom)?.map((n) => `${n.id} ${n.name} ${n.read ? 'read' : 'new'}`)
const catDm = (id: number, read = false) => ({ ...note(id, 'cat'), kind: 'dm', read })
const heard = (id: number) => event({ kind: 'frame', frame: { type: 'notification', ...catDm(id), channel: undefined } })
const fail = (how: () => Response = down) => (failing = (path) => (PRIVATE.test(path) ? how : null))
const up = () => (failing = () => null)
const become = async (name: string | null) => {
  who = name
  store.set(meAtom, name)
  closeAllDms()
  forgetNotifications()
  if (name) {
    void loadDms()
    void loadNotifications()
  }
  void loadMyProfile()
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(async () => {
  up()
  inbox = null
  bio = 'words'
  avatar = 7
  stage.line = null
  stage.holds = PRIVATE
  store.set(viewerUnsureAtom, false)
  await become(null)
  await openPage('/', { '/': Asks })
  await pass(100)
  stage.asks.length = 0
  stage.reports.length = 0
})
afterEach(async () => {
  leave()
  await become(null)
  await see('visible')
  queryClient.clear()
})

test('ten minutes without an answer cost each list about two asks a minute and one report', async () => {
  fail(() => says(500, { error: 'broke' }))
  await become('ann')
  await pass(600_000)
  for (const asked of counts()) assert.ok(asked >= 15 && asked <= 30, String(counts()))
  for (const path of [DMS, NOTES, mineOf('ann')]) assert.equal(stage.reports.filter((said) => said.includes(`GET ${path}: `)).length, 1, path)
  up()
  await pass(45_000)
  assert.deepEqual(shown(), full('ann'))
})

for (const [why, how] of FAILURES)
  test(`lists whose first two answers are ${why} fill in while the link stays open`, async () => {
    const left = new Map<string, number>([...LISTS, mineOf('ann')].map((path) => [path, 2]))
    failing = (path) => {
      const more = left.get(path) ?? 0
      left.set(path, more - 1)
      return more > 0 ? how : null
    }
    await become('ann')
    assert.deepEqual(shown(), NOTHING)
    await pass(10_000)
    assert.deepEqual(counts(), [3, 3, 3, 3])
    assert.deepEqual(shown(), full('ann'))
    await pass(600_000)
    assert.deepEqual(counts(), [3, 3, 3, 3])
  })

test('a visitor who is not signed in asks no more than before', async () => {
  fail()
  queryClient.clear()
  await openPage('/', { '/': Asks })
  await pass(600_000)
  assert.deepEqual(counts(), [0, 0, 2, 0])
})

test('a link that opens during the wait does not start the waiting over', async () => {
  fail()
  await become('ann')
  await pass(120_000)
  const before = [count(DMS), count(NOTES)]
  link(false)
  link(true)
  await pass(15_000)
  assert.deepEqual([count(DMS), count(NOTES)], before.map((n) => n + 1))
})

test('a refused login ends the asks', async () => {
  fail(() => says(401, { error: 'log in first' }))
  await become('ann')
  await pass(5_000)
  const asked = counts()
  assert.deepEqual([asked[0], asked[1], asked[3]], [1, 1, 1])
  await pass(600_000)
  assert.deepEqual(counts(), asked)
})

test('a list told to wait waits that long', async () => {
  fail(() => says(429, { error: 'slow down', retry_after: 60 }))
  await become('ann')
  await pass(59_000)
  assert.deepEqual([count(DMS), count(NOTES), count(mineOf('ann'))], [1, 1, 1])
  up()
  await pass(4_000)
  assert.deepEqual([count(DMS), count(NOTES), count(mineOf('ann'))], [2, 2, 2])
})

test('a hidden page is silent and asks once it is looked at', async () => {
  fail()
  await become('ann')
  await see('hidden')
  await pass(2_000)
  const asked = [count(DMS), count(NOTES), count(mineOf('ann'))]
  await pass(300_000)
  assert.deepEqual([count(DMS), count(NOTES), count(mineOf('ann'))], asked)
  up()
  await see('visible')
  focus()
  await pass(3_000)
  assert.deepEqual([shown().chats, shown().notes, shown().picture], [['annpal 1'], ['annfan'], 7])
})

test('signing out ends the asks', async () => {
  fail()
  await become('ann')
  await pass(3_000)
  await become(null)
  stage.asks.length = 0
  await pass(600_000)
  assert.deepEqual([count(DMS), count(NOTES), count(mineOf('ann'))], [0, 0, 0])
  assert.ok(count(ASKS) <= 1)
})

for (const to of ['bob', null, 'ann'] as const)
  for (const late of ['lands', 'fails'] as const)
    test(`a second ask of ann's that ${late} after ${to ? `signing in as ${to}` : 'signing out'} changes nothing`, async () => {
      fail()
      await become('ann')
      await pass(100)
      const old = hold()
      up()
      if (late === 'fails') fail()
      await pass(4_000)
      assert.ok(old.length >= 3)
      up()
      stage.line = null
      if (to === 'ann') await become(null)
      const fresh = hold()
      await become(to)
      await release(old)
      stage.line = fresh
      assert.deepEqual({ ...shown(), asks: undefined }, NOTHING)
      assert.ok(!shown().asks?.includes('ask-ann'))
      await release(fresh)
      await pass(1_000)
      const now = shown()
      if (to) assert.deepEqual(now, full(to))
      else assert.deepEqual([now.chats, now.notes, now.picture], [[], undefined, null])
      const asked = stage.asks.length
      await pass(120_000)
      assert.equal(stage.asks.length, asked)
    })

test('an answer that crosses a login in another tab is not shown but asked for again', async () => {
  fail()
  await become('ann')
  up()
  const held = hold()
  await pass(2_000)
  tellLogin('in')
  await release(held)
  assert.deepEqual([shown().chats, shown().notes], [[], undefined])
  await pass(6_000)
  assert.deepEqual([shown().chats, shown().notes], [['annpal 1'], ['annfan']])
})

test('nothing is asked while it is unsure who is here, and at once when it is sure', async () => {
  fail()
  await become('ann')
  store.set(viewerUnsureAtom, true)
  up()
  const asked = [count(DMS), count(NOTES), count(mineOf('ann'))]
  await pass(120_000)
  assert.deepEqual([count(DMS), count(NOTES), count(mineOf('ann'))], asked)
  store.set(viewerUnsureAtom, false)
  await pass(100)
  assert.deepEqual([shown().chats, shown().notes, shown().picture], [['annpal 1'], ['annfan'], 7])
})

test('what the link brings during the asks stays when an older answer lands', async () => {
  fail()
  await become('ann')
  up()
  const held = hold()
  await pass(2_000)
  assert.ok(held.length >= 2)
  event({ kind: 'frame', frame: { type: 'dm', ...line(5, 'annpal') } })
  event({ kind: 'frame', frame: { type: 'notification', ...note(6, 'cat'), channel: undefined } })
  await release(held)
  await pass(1_000)
  assert.equal(store.get(dmsAtom).find((d) => d.name === 'annpal')?.last?.id, 5)
  assert.ok(store.get(notificationsAtom)?.some((n) => n.name === 'cat'))
  assert.equal(store.get(unreadNotificationsAtom), 2)
})

test('the failed words stay up during a quiet ask and go when try again is pressed', async () => {
  fail()
  await become('ann')
  assert.equal(store.get(notificationsFailedAtom), true)
  const seen: boolean[] = []
  const stop = store.sub(notificationsFailedAtom, () => seen.push(store.get(notificationsFailedAtom)))
  await pass(30_000)
  assert.deepEqual(seen, [])
  void loadNotifications()
  assert.equal(store.get(notificationsFailedAtom), false)
  await pass(50)
  up()
  await pass(40_000)
  assert.deepEqual([seen, shown().bell], [[false, true, false], 1])
  stop()
})

test('a picture and a line saved during a second ask are not undone by its older answer', async () => {
  fail()
  await become('ann')
  up()
  const held = hold()
  stage.holds = /^\/api\/users\/ann$/
  await pass(2_000)
  stage.line = null
  assert.equal(held.length, 1)
  avatar = 8
  assert.equal(await pickMyAvatar('custom'), true)
  store.set(profileBioAtom, 'new words')
  bio = 'new words'
  await saveMyBio()
  await release(held)
  await pass(2_000)
  assert.deepEqual([store.get(myAvatarVersionAtom), store.get(profileBioAtom)], [8, 'new words'])
})

const READS = {
  notify_read: { type: 'notify_read', name: 'ann', id: 8 },
  dm_read: { type: 'dm_read', name: 'ann', peer: 'cat', peer_id: 'id-cat' }
}
for (const [how, frame] of Object.entries(READS))
  for (const when of ['before', 'during'] as const)
    test(`a replaced message row does not come back when ${how} lands ${when} the second ask`, async () => {
      fail()
      await become('ann')
      up()
      inbox = [catDm(8, true)]
      const held = when === 'during' ? hold() : []
      if (when === 'during') await pass(2_000)
      heard(5)
      heard(8)
      event({ kind: 'frame', frame })
      await release(held)
      stage.line = null
      await pass(40_000)
      assert.deepEqual([rows(), shown().bell], [['8 cat read'], 0])
    })

test('a replaced channel row does not come back when chat_read lands during the second ask', async () => {
  fail()
  await become('ann')
  up()
  const row = (id: number, read = false) => ({ ...note(id, 'cat'), kind: 'chat', channel: 'den/main', read })
  inbox = [row(8, true)]
  const held = hold()
  await pass(2_000)
  for (const id of [5, 8]) event({ kind: 'frame', frame: { type: 'notification', ...row(id) } })
  event({ kind: 'frame', frame: { type: 'chat_read', name: 'ann', channel: 'den/main' } })
  await release(held)
  await pass(1_000)
  assert.deepEqual([rows(), shown().bell], [['8 cat read'], 0])
})

test('a row heard during an ask that fails is there when the next one lands', async () => {
  fail()
  await become('ann')
  const held = hold()
  await pass(2_000)
  heard(8)
  await release(held)
  stage.line = null
  up()
  inbox = [catDm(8)]
  await pass(40_000)
  assert.deepEqual([rows(), shown().bell], [['8 cat new'], 1])
})

test('words emptied while the picture is asked for again stay empty, and another account gets its own', async () => {
  failing = (path) => (path.endsWith('/avatar/use') ? () => says(503, { error: 'busy' }) : null)
  await become('ann')
  assert.equal(store.get(profileBioAtom), 'words')
  store.set(profileBioAtom, '')
  const before = count(mineOf('ann'))
  await pass(40_000)
  assert.ok(count(mineOf('ann')) > before)
  assert.equal(store.get(profileBioAtom), '')
  up()
  await pass(40_000)
  assert.deepEqual([store.get(profileBioAtom), store.get(myAvatarVersionAtom)], ['', 7])
  bio = 'other words'
  await become('bob')
  assert.equal(store.get(profileBioAtom), 'other words')
})
