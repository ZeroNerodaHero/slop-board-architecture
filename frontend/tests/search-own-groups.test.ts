import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, hold, leave, link, openPage, pass, release, says, setStage, settle, stage } from './fake-page.ts'

await setStage([[/\/Tooltip\.tsx$/, `export const Tooltip = ({ children }) => children`]], '/')
const { useAtomValue } = await import('jotai')
const { api } = await import('../src/infra/api.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { follow, forgetFollowing, loadFollowing, unfollow } = await import('../src/infra/atoms/follow-atoms.ts')
const { joinGroup } = await import('../src/infra/atoms/groups-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { markFoundGroup } = await import('../src/infra/found-marks.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { useSiteSearch } = await import('../src/infra/site-search.ts')
const { store } = await import('../src/infra/store.ts')
const { put, searchesAtom } = await import('../src/app/search/search-state.ts')
const { useFriendship } = await import('../src/shared-components/useFriendship.ts')
await import('../src/infra/atoms/notification-atoms.ts')

let who: string | null = 'ann'
let inside = new Set<string>()
let others = 4
let added = new Set<string>()
let failing = false
const kind = (items: unknown[]) => ({ items, more: false })
const found = () => ({
  boards: kind([]),
  threads: kind([]),
  people: kind([{ name: 'bob', avatar: null, verified: true, oauth_verified: false, following: added.has(`${who} bob`), added_you: false }]),
  groups: kind([{ name: 'apples', slug: 'apples', title: `apples for ${who}`, tag: 7, color: '#fff', icon: null, mine: inside.has(who ?? ''), members: others + inside.size, line: 'x' }])
})
stage.answer = (path) => {
  if (path === '/api/me') return who ? says(200, { name: who, account: true, id: `id-${who}` }) : says(401, { error: 'log in' })
  if (path === '/api/search/all') return failing ? down() : says(200, found())
  if (path === '/api/following') return says(200, [...added].filter((one) => one.startsWith(`${who} `)).map((one) => ({ name: one.split(' ')[1], verified: true, avatar: null, bio: '', presence: 'offline', mutual: false, followed_at: '2026-01-01T00:00:00Z' })))
  if (path === '/api/groups/apples/join') inside.add(who!)
  if (path === '/api/groups/apples/leave') inside.delete(who!)
  if (path === '/api/users/bob/follow') added.add(`${who} bob`)
  if (path === '/api/users/bob/unfollow') added.delete(`${who} bob`)
  if (/\/(join|leave|follow|unfollow)$/.test(path)) return new Response(null, { status: 204 })
  if (path === '/api/explore') return says(200, { yours: [], discover: [] })
  return says(200, [])
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

let board: string | null = null
let drawn: string[] = []
const friends: string[] = []
const Friend = ({ person }: { person: { name: string; following: boolean; added_you?: boolean } }) => {
  friends.push(useFriendship({ name: person.name, added: person.following, addedYou: person.added_you }).state)
  return null
}
const { createElement } = await import('react')
const Search = () => {
  const { found: answer } = useSiteSearch('apple', board)
  const [one] = answer?.groups.items ?? []
  const now = one ? `${one.mine ? 'in' : 'join'} ${one.members}` : 'none'
  if (drawn.at(-1) !== now) drawn.push(now)
  titles.push(one?.title ?? '')
  const [person] = answer?.people.items ?? []
  return person ? createElement(Friend, { person }) : null
}
const Page = () => (useAtomValue(searchesAtom).phone?.words ? createElement(Search) : null)
const titles: string[] = []
const asks = () => stage.asks.filter((ask) => ask.path === '/api/search/all').length
const shown = () => drawn.at(-1)
const open = async () => {
  drawn = []
  put('phone', { words: 'apple' })
  await openPage('/', { '/': Page })
}
const frame = (what: string, name: string, more: object = {}) => event({ kind: 'frame', frame: { type: 'group', group: 'apples', what, who: name, ...more } })
const signAs = async (name: string | null) => {
  who = name
  tellLogin(name ? 'in' : 'out')
  store.set(meAtom, name)
  await settle()
  assert.equal(store.get(searchesAtom).phone, undefined)
  put('phone', { words: 'apple' })
  await settle()
}

beforeEach(async () => {
  who = 'ann'
  inside = new Set()
  added = new Set()
  others = 4
  failing = false
  board = null
  store.set(meAtom, 'ann')
  await pass(1_000)
  stage.asks.length = 0
  titles.length = 0
})
afterEach(async () => {
  leave()
  stage.line = null
  queryClient.clear()
  forgetFollowing()
  await pass(3_000)
})

test('a group joined on its own page is in, with you counted, back in the search', async () => {
  await open()
  await pass(400)
  assert.equal(shown(), 'join 4')
  leave()
  await pass(3_000)
  await api.joinGroup('apples')
  await pass(3_000)
  await open()
  await pass(1_000)
  assert.deepEqual([shown(), asks()], ['in 5', 2])
})

test('a group left on its own page can be joined, without you counted, back in the search', async () => {
  inside.add('ann')
  await open()
  await pass(400)
  assert.equal(shown(), 'in 5')
  leave()
  await api.leaveGroup('apples')
  await pass(3_000)
  await open()
  await pass(1_000)
  assert.deepEqual([shown(), asks()], ['join 4', 2])
})

test('with no change to your groups the answer is kept for 30 seconds', async () => {
  await open()
  await pass(400)
  leave()
  await pass(20_000)
  await open()
  await pass(1_000)
  assert.equal(asks(), 1)
})

test('a join in another tab is asked about when you come back', async () => {
  await open()
  await pass(400)
  leave()
  await pass(1_000)
  inside.add('ann')
  localStorage.setItem('groups-mark', String(Date.now()))
  await open()
  await pass(1_000)
  assert.deepEqual([shown(), asks()], ['in 5', 2])
})

test('a join, a leave and a ban elsewhere show at once in an open search, without a request', async () => {
  await open()
  await pass(400)
  frame('joined', 'ann', { avatar: null, joined: 1, members: 6 })
  await pass(100)
  assert.equal(shown(), 'in 6')
  frame('left', 'ann', { by: 'leave', members: 5 })
  await pass(100)
  assert.equal(shown(), 'join 5')
  frame('joined', 'ann', { avatar: null, joined: 1, members: 6 })
  frame('banned', 'ann', { reason: '', members: 5 })
  await pass(100)
  assert.deepEqual([shown(), asks()], ['join 5', 1])
})

test('someone else joining does not put you in', async () => {
  await open()
  await pass(400)
  frame('joined', 'cat', { avatar: null, joined: 1, members: 5 })
  await pass(100)
  assert.deepEqual([drawn, asks()], [['none', 'join 4'], 1])
})

for (const first of ['word', 'answer']) {
  test(`a join in the search counts you once and never goes back, the live ${first} first`, async () => {
    await open()
    await pass(400)
    const told = () => frame('joined', 'ann', { avatar: null, joined: 1, members: 5 })
    if (first === 'word') told()
    const done = joinGroup('apples')
    await pass(500)
    assert.ok(await done)
    markFoundGroup('apples', true)
    if (first === 'answer') told()
    await pass(500)
    assert.deepEqual(drawn, ['none', 'join 4', 'in 5'])
    leave()
    await open()
    await pass(1_000)
    assert.deepEqual(drawn, ['in 5'])
  })
}

test('an answer already on its way when you joined is never drawn', async () => {
  hold()
  await open()
  await pass(400)
  const [late] = stage.line!
  stage.line = null
  await api.joinGroup('apples')
  await release([late!])
  await pass(1_000)
  assert.deepEqual([drawn, asks()], [['none', 'in 5'], 2])
})

test('the same with a join on another device', async () => {
  hold()
  await open()
  await pass(400)
  const line = stage.line!
  stage.line = null
  inside.add('ann')
  frame('joined', 'ann', { avatar: null, joined: 1, members: 5 })
  await release(line)
  await pass(1_000)
  assert.deepEqual([drawn, asks()], [['none', 'in 5'], 2])
})

test('when the second ask fails the first answer is shown, and asked about again on the way back', async () => {
  hold()
  await open()
  await pass(400)
  const line = stage.line!
  stage.line = null
  await api.joinGroup('apples')
  failing = true
  await release(line)
  await pass(1_000)
  assert.equal(shown(), 'join 4')
  leave()
  failing = false
  await open()
  await pass(1_000)
  assert.equal(shown(), 'in 5')
})

test('a search inside one board holds no groups and is not asked again after a join', async () => {
  board = 'tech'
  await open()
  await pass(400)
  leave()
  await api.joinGroup('apples')
  await open()
  await pass(1_000)
  assert.equal(asks(), 1)
})

for (const next of ['bob', null]) {
  const name = next ?? 'nobody'
  test(`from ann to ${name}: her answer is gone at once`, async () => {
    inside.add('ann')
    await open()
    await pass(400)
    assert.equal(titles.at(-1), 'apples for ann')
    titles.length = 0
    await signAs(next)
    await pass(1_000)
    assert.ok(!titles.includes('apples for ann'), titles.join())
    assert.deepEqual([titles.at(-1), shown()], [`apples for ${next}`, 'join 5'])
  })

  for (const second of [false, true]) {
    test(`from ann to ${name} with ${second ? 'the second' : 'a first'} ask still running`, async () => {
      hold()
      await open()
      await pass(400)
      let line = stage.line!
      if (second) {
        stage.line = null
        await api.joinGroup('apples')
        hold()
        for (const go of line) go()
        await settle()
        line = stage.line!
        assert.equal(line.length, 1)
      }
      stage.line = null
      await signAs(next)
      await release(line)
      await pass(1_000)
      assert.ok(!titles.includes('apples for ann'), titles.join())
      assert.equal(titles.at(-1), `apples for ${next}`)
    })
  }

  test(`from ann to ${name} while the new ask fails shows nothing of hers`, async () => {
    inside.add('ann')
    await open()
    await pass(400)
    leave()
    await api.leaveGroup('apples')
    failing = true
    await signAs(next)
    titles.length = 0
    await open()
    await pass(5_000)
    assert.deepEqual([...new Set(titles)], [''])
  })
}

for (const listed of [true, false]) {
  test(`a friend asked and taken back on the profile is right in the search, the friends list ${listed ? 'loaded' : 'missing'}`, async () => {
    if (listed) await loadFollowing()
    await open()
    await pass(400)
    assert.equal(friends.at(-1), 'none')
    leave()
    assert.ok(await follow('bob'))
    await open()
    await pass(100)
    assert.equal(friends.at(-1), 'sent')
    leave()
    assert.ok(await unfollow('bob'))
    await open()
    await pass(100)
    assert.equal(friends.at(-1), 'none')
  })
}

test('a friend asked in another tab is right in an open search', async () => {
  await loadFollowing()
  await open()
  await pass(400)
  added.add('ann bob')
  event({ kind: 'frame', frame: { type: 'follows_changed', to: 'ann' } })
  await pass(3_000)
  assert.equal(friends.at(-1), 'sent')
})
