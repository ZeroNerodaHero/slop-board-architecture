import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, FAILURES, focus, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage([], '/', /(nothing|prefs)\.tsx$/)

const { useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { accountAtom, meAtom, myIdAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { useBoards, useMine } = await import('../src/app/board/data.ts')
const { useFilters } = await import('../src/app/board/prefs.tsx')
const { setFavorite, useFavorites } = await import('../src/infra/favorites.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { useAsks } = await import('../src/infra/use-asks.ts')

const ASKS = '/api/anon-requests'
const FILTERS = '/api/me/board-filters'
const STARS = '/api/me/watches'
const MINE = '/api/boards/tech/threads/a/mine'
const BOARDS = '/api/boards'
const LISTS = [FILTERS, STARS, MINE]

let who: string | null = 'ann'
let how: (() => Response) | null = null
let left = Infinity
const now = { words: '', ready: false, stars: '', failed: false, retry: () => undefined as void, mine: '' }
const drawn: string[] = []
const thread = (slug: string) => ({ board: 'tech', hue: 10, slug, subject: slug, archived: false, excerpt: null, at: 5 })

const asked = new Map<string, number>()
stage.answer = (path) => {
  if (![ASKS, BOARDS, ...LISTS].includes(path)) return says(200, {})
  asked.set(path, (asked.get(path) ?? 0) + 1)
  if (how && asked.get(path)! <= left) return how
  if (path === ASKS) return says(200, { requests: [] })
  if (path === BOARDS) return says(200, { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 0 })
  if (path === FILTERS) return says(200, { words: [`${who}word`], hiddenBoards: [] })
  if (path === STARS) return says(200, { watches: [{ ...thread(`${who}star`), unread: 0 }], away: [] })
  return says(200, { postIds: [who === 'ann' ? 1 : who === 'bob' ? 2 : 3] })
}

const Page = () => {
  const { filters, ready } = useFilters()
  const { threads, failed, retry } = useFavorites()
  const mine = [...useMine('tech', 'a').mine].join()
  useAsks()
  useLayoutEffect(() => {
    Object.assign(now, { words: filters.words.join(), ready, stars: threads.map(({ slug }) => slug).join(), failed, retry, mine })
    drawn.push(`${ready ? 'ready' : 'waits'} ${failed ? 'failed' : 'fine'}`)
  })
  return null
}
const count = (path: string) => asked.get(path) ?? 0
const counts = () => LISTS.map(count)
const shown = () => [now.words, now.stars, now.mine]
const NOTHING = ['', '', '']
const full = (name: string) => [`${name}word`, `${name}star`, name === 'ann' ? '1' : '2']
const fail = (next: () => Response = down, times = Infinity) => {
  how = next
  left = times
}
const up = () => void (how = null)
const become = async (name: string | null) => {
  who = name
  store.set(myIdAtom, name && `id-${name}`)
  store.set(meAtom, name)
  store.set(accountAtom, store.get(accountAtom) + 1)
  await pass(50)
}
const open = async () => {
  await openPage('/', { '/': Page })
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } })

beforeEach(async () => {
  up()
  stage.line = null
  stage.holds = /^\/api\/(me\/|boards\/|anon)/
  store.set(viewerUnsureAtom, false)
  localStorage.removeItem('boards:filters:seen')
  await become('ann')
  queryClient.clear()
  asked.clear()
  drawn.length = 0
  stage.reports.length = 0
})
afterEach(async () => {
  leave()
  await become(null)
  await see('visible')
  queryClient.clear()
})

for (const [why, broke] of FAILURES)
  test(`private lists whose first two answers are ${why} fill in by themselves`, async () => {
    fail(broke, 2)
    await open()
    assert.deepEqual(shown(), NOTHING)
    await pass(15_000)
    assert.deepEqual(counts(), [3, 3, 3])
    assert.deepEqual(shown(), full('ann'))
    await pass(600_000)
    assert.deepEqual(counts(), [3, 3, 3])
  })

test('a server that stays away is asked no more often than for the other lists, and told of once', async () => {
  fail(() => says(500, { error: 'broke' }))
  await open()
  await pass(100_000)
  const most = count(ASKS)
  assert.ok(most >= 5 && most <= 12, String(most))
  for (const path of LISTS) assert.ok(Math.abs(count(path) - most) <= 3, `${path} ${count(path)} ${most}`)
  await pass(500_000)
  for (const path of LISTS) assert.ok(count(path) >= 12 && count(path) <= 30, `${path} ${count(path)}`)
  for (const path of LISTS) assert.ok(stage.reports.filter((said) => said.includes(`GET ${path}: `)).length <= 2, path)
  up()
  await pass(45_000)
  assert.deepEqual(shown(), full('ann'))
})

test('the hidden words are asked for together with the boards', async () => {
  const times = (path: string) => stage.asks.filter((ask) => ask.path === path && ask.at > from).map(({ at }) => at)
  const Boards = () => (useBoards(), useFilters(), null)
  fail()
  await openPage('/', { '/': Boards })
  await pass(5_000)
  const from = Date.now()
  await pass(100_000)
  assert.ok(times(BOARDS).length >= 3)
  assert.deepEqual(times(FILTERS), times(BOARDS))
})

test('the page stands still while a list that failed is asked for again', async () => {
  fail()
  await open()
  await pass(4_000)
  assert.deepEqual([now.ready, now.failed], [true, true])
  drawn.length = 0
  await pass(60_000)
  const held = hold()
  await pass(40_000)
  assert.ok(held.length > 0)
  assert.deepEqual([now.ready, now.failed], [true, true])
  assert.deepEqual([...new Set(drawn)].filter((what) => what !== 'ready failed'), [])
  await release(held)
})

test('try again asks at once', async () => {
  fail()
  await open()
  await pass(60_000)
  up()
  const before = count(STARS)
  now.retry()
  await pass(200)
  assert.equal(count(STARS), before + 1)
  assert.deepEqual([now.stars, now.failed], ['annstar', false])
})

test('a star pressed while the list is away does not keep the asks doubled', async () => {
  fail()
  await open()
  await pass(5_000)
  setFavorite(thread('b'), true)
  await pass(300_000)
  const before = [count(STARS), count(ASKS)]
  await pass(300_000)
  assert.ok(count(STARS) - before[0]! <= count(ASKS) - before[1]! + 3, `${count(STARS) - before[0]!} ${count(ASKS) - before[1]!}`)
  up()
  await pass(45_000)
  assert.deepEqual(shown(), full('ann'))
})

test('a refused login ends the asks', async () => {
  fail(() => says(401, { error: 'log in first' }))
  await open()
  await pass(5_000)
  const before = counts()
  assert.deepEqual(before, [2, 2, 2])
  await pass(600_000)
  assert.deepEqual(counts(), before)
})

test('leaving the page or signing out ends the asks', async () => {
  fail()
  await open()
  await pass(5_000)
  await become(null)
  await pass(5_000)
  const out = counts()
  await pass(600_000)
  assert.deepEqual(counts(), out)
  await become('ann')
  await pass(5_000)
  leave()
  await pass(100)
  const before = counts()
  await pass(600_000)
  assert.deepEqual(counts(), before)
})

test('a visitor asks once and once more, as before', async () => {
  await become(null)
  asked.clear()
  fail()
  await open()
  await pass(600_000)
  assert.deepEqual(counts(), [0, 0, 2])
})

test('a hidden page is silent and asks once it is looked at', async () => {
  fail()
  await open()
  await pass(5_000)
  await see('hidden')
  const before = counts()
  await pass(300_000)
  assert.deepEqual(counts(), before)
  up()
  await see('visible')
  focus()
  await pass(3_000)
  assert.deepEqual(shown(), full('ann'))
})

test('nothing is asked while it is unsure who is here', async () => {
  fail()
  await open()
  await pass(3_000)
  store.set(viewerUnsureAtom, true)
  await pass(100)
  up()
  const before = counts()
  await pass(120_000)
  assert.deepEqual(counts(), before)
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.deepEqual(shown(), full('ann'))
})

for (const to of ['bob', null] as const)
  for (const late of ['lands', 'fails'] as const)
    test(`a later ask of ann's that ${late} after ${to ? 'bob signed in' : 'signing out'} is shown to nobody`, async () => {
      fail()
      await open()
      await pass(3_000)
      const before = counts()
      const old = hold()
      if (late === 'lands') up()
      await pass(15_000)
      assert.deepEqual(counts(), before.map((n) => n + 1))
      fail()
      stage.line = null
      const seen = drawn.length
      await become(to)
      await release(old)
      await pass(3_000)
      assert.ok(drawn.length >= seen)
      assert.deepEqual(shown(), NOTHING)
      up()
      await pass(60_000)
      if (to) assert.deepEqual(shown(), full('bob'))
      else assert.deepEqual(shown(), NOTHING)
      assert.ok(!localStorage.getItem('boards:filters:seen')?.includes('annword'))
    })
