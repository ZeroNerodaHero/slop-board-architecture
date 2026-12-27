import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, FAILURES, focus, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/ThreadPreviewCard\.tsx$/, 'export const ThreadPreviewCard = ({ thread }) => shows(thread.slug);'],
    [/ChatLineParts\.tsx$/, 'export const useLongPress = () => ({ open: false, handlers: {} });'],
    [/tile-favorite\.tsx$/, 'export const useTileFavorite = () => ({ change: null });']
  ],
  '/',
  /(nothing|prefs|recent|SearchResults)\.tsx$/
)
const make = document.createElement.bind(document)
document.createElement = ((name: string) => Object.assign(make(name), { closest: () => null })) as typeof document.createElement

const { ThreadTiles } = await import('../src/app/home/recent.tsx')
const { startEvents } = await import('../src/infra/events.ts')
const { accountAtom, meAtom, myIdAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { keepOpened } = await import('../src/infra/my-threads.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const THREADS = '/api/me/threads'
const BOARDS = '/api/boards'
const KEPT = 'threads:mine:id-'

let cookie: string | null = 'ann'
let how: (() => Response) | null = null
let left = Infinity
let broken = [THREADS]
let asked = 0
const thread = (slug: string) => ({ board: 'tech', hue: 10, slug, subject: slug, archived: false, excerpt: null, at: 5 })
stage.answer = (path) => {
  if (path === THREADS) asked += 1
  if (how && broken.includes(path) && (path !== THREADS || asked <= left)) return how
  if (path === THREADS) return says(200, { opened: [], posted: cookie ? [thread(`${cookie}thread`)] : [] })
  if (path === BOARDS) return says(200, { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 0 })
  if (path === '/api/me/board-filters') return says(200, { words: [], hiddenBoards: [] })
  if (path === '/api/me/watches') return says(200, { watches: [], away: [] })
  return says(200, {})
}

const fail = (next: () => Response = down, times = Infinity, paths = [THREADS]) => {
  how = next
  left = times
  broken = paths
}
const up = () => void (how = null)
const shown = () => [...stage.shown]
const saved = (who: string) => localStorage.getItem(KEPT + who) ?? ''
const timesOf = (path: string, from: number) => stage.asks.filter((ask) => ask.path === path && ask.at > from).map(({ at }) => at)
const become = async (name: string | null) => {
  cookie = name
  store.set(myIdAtom, name && `id-${name}`)
  store.set(meAtom, name)
  store.set(accountAtom, store.get(accountAtom) + 1)
  await pass(50)
}
const open = async () => {
  await openPage('/', { '/': ThreadTiles })
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } })

beforeEach(async () => {
  up()
  stage.line = null
  stage.holds = /^\/api\/me\/threads/
  store.set(viewerUnsureAtom, false)
  for (const who of ['ann', 'bob']) localStorage.removeItem(KEPT + who)
  localStorage.removeItem('threads:mine:guest')
  await become('ann')
  queryClient.clear()
  asked = 0
  stage.asks.length = 0
  stage.reports.length = 0
})
afterEach(async () => {
  leave()
  await become(null)
  await see('visible')
  queryClient.clear()
})

for (const [why, broke] of FAILURES)
  test(`one answer that is ${why} is asked for again, and the threads are there`, async () => {
    fail(broke, 1)
    await open()
    assert.deepEqual(shown(), [])
    await pass(2_000)
    assert.deepEqual([asked, shown()], [2, ['annthread']])
    await pass(600_000)
    assert.equal(asked, 2)
  })

for (const [why, broke] of FAILURES)
  test(`an outage longer than the second try (${why}) fills in by itself`, async () => {
    fail(broke, 6)
    await open()
    await pass(3_000)
    assert.deepEqual(shown(), [])
    await pass(20_000)
    assert.deepEqual([asked, shown()], [7, ['annthread']])
    await pass(600_000)
    assert.equal(asked, 7)
  })

test('a long outage is told of once and asked about ever more slowly', async () => {
  fail(() => says(500, { error: 'broke' }))
  await open()
  await pass(100_000)
  assert.ok(asked >= 5 && asked <= 12, String(asked))
  assert.ok(stage.reports.filter((said) => said.includes(`GET ${THREADS}`)).length <= 2)
  up()
  await pass(45_000)
  assert.deepEqual(shown(), ['annthread'])
})

test('while the boards are away too, the threads are asked for together with them', async () => {
  fail(down, Infinity, [THREADS, BOARDS])
  await open()
  await pass(5_000)
  const from = Date.now()
  await pass(100_000)
  assert.ok(timesOf(BOARDS, from).length >= 3)
  assert.deepEqual(timesOf(THREADS, from), timesOf(BOARDS, from))
  up()
  await pass(45_000)
  assert.deepEqual(shown(), ['annthread'])
})

test('threads this browser holds stay while the refresh fails', async () => {
  await open()
  assert.deepEqual(shown(), ['annthread'])
  leave()
  queryClient.clear()
  fail()
  await open()
  assert.deepEqual(shown(), ['annthread'])
  await pass(60_000)
  assert.deepEqual(shown(), ['annthread'])
})

test('a refused login ends the asks', async () => {
  fail(() => says(401, { error: 'log in first' }))
  await open()
  await pass(5_000)
  assert.equal(asked, 2)
  await pass(600_000)
  assert.equal(asked, 2)
})

test('leaving the page or signing out ends the asks', async () => {
  fail()
  await open()
  await pass(5_000)
  await become(null)
  const out = asked
  await pass(600_000)
  assert.equal(asked, out)
  await become('ann')
  await pass(5_000)
  assert.ok(asked > out)
  leave()
  await pass(100)
  const before = asked
  await pass(600_000)
  assert.equal(asked, before)
})

test('a visitor asks once and once more, and no further', async () => {
  await become(null)
  keepOpened({ ...thread('seen'), first: null })
  fail()
  await open()
  await pass(600_000)
  assert.deepEqual([asked, shown()], [2, ['seen']])
})

test('a hidden page is silent and asks once it is looked at', async () => {
  fail()
  await open()
  await pass(5_000)
  await see('hidden')
  const before = asked
  await pass(300_000)
  assert.equal(asked, before)
  up()
  await see('visible')
  focus()
  await pass(3_000)
  assert.deepEqual(shown(), ['annthread'])
})

for (const to of ['bob', null] as const) {
  test(`${to ? 'signing in as bob' : 'signing out'} while the second try waits shows and keeps nothing of ann's`, async () => {
    fail(down, 1)
    await open()
    await pass(500)
    assert.equal(asked, 1)
    await become(to)
    await pass(60_000)
    assert.deepEqual(shown(), to ? ['bobthread'] : [])
    assert.ok(!saved('ann').includes('thread') && !saved('bob').includes('ann'))
  })

  for (const late of ['lands', 'fails'] as const)
    for (const wait of [2_000, 15_000])
      test(`an ask of ann's after ${wait} ms that ${late} once ${to ? 'bob signed in' : 'ann signed out'} is shown to nobody`, async () => {
        fail()
        await open()
        if (wait > 2_000) await pass(3_000)
        const old = hold()
        if (late === 'lands') up()
        await pass(wait)
        assert.ok(old.length > 0)
        fail()
        stage.line = null
        await become(to)
        await release(old)
        await pass(3_000)
        assert.deepEqual([shown(), saved('ann'), saved('bob')], [[], '', ''])
        up()
        await pass(60_000)
        assert.deepEqual(shown(), to ? ['bobthread'] : [])
        assert.ok(!saved('bob').includes('ann'))
      })
}

test('bob signs in on another tab while the second try waits: nothing is asked, shown or kept for ann until it is clear who is here', async () => {
  fail(down, 1)
  await open()
  await pass(500)
  cookie = 'bob'
  store.set(viewerUnsureAtom, true)
  await pass(120_000)
  assert.deepEqual([asked, shown(), saved('ann')], [1, [], ''])
  cookie = 'ann'
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.deepEqual(shown(), ['annthread'])
})

for (const told of ['the login mark', 'the doubt'] as const)
  test(`an answer for bob that ${told} of another tab overtakes is not taken for ann's`, async () => {
    fail(down, 1)
    await open()
    const old = hold()
    cookie = 'bob'
    await pass(2_000)
    assert.equal(old.length, 1)
    if (told === 'the doubt') store.set(viewerUnsureAtom, true)
    else tellLogin('in')
    await release(old)
    await pass(100)
    assert.deepEqual([shown(), saved('ann')], [[], ''])
    await become('bob')
    store.set(viewerUnsureAtom, false)
    await pass(3_000)
    assert.deepEqual([shown(), saved('ann')], [['bobthread'], ''])
  })
