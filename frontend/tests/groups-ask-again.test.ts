import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { createElement, useEffect } from 'react'

import { down, event, FAILURES, focus, go, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/PageFrame\.tsx$/, "const told = (part) => (Array.isArray(part) ? part.some(told) : part?.type === 'p' && part.props['aria-live'] === 'polite'); export const PageFrame = ({ children }) => { shows(told(children) ? 'error' : ''); return children }"],
    [/Carousel\.tsx$/, 'export const Carousel = ({ children }) => children'],
    [/Skeleton\.tsx$/, "export const Skeleton = () => shows('loading')"],
    [/GroupSquare\.tsx$/, "export const GROUP_SQUARE_BOX = ''; export const GroupSquare = ({ server }) => shows(server.name)"]
  ],
  '/groups',
  /ExplorePage\.tsx$/
)

const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { useTrending } = await import('../src/infra/atoms/home-atoms.ts')
const { forgetMyServers, joinGroup } = await import('../src/infra/atoms/groups-atoms.ts')
const { useGroupLists } = await import('../src/app/home/group-lists.ts')
const { ExplorePage } = await import('../src/app/explore/ExplorePage.tsx')

const Word = ({ is }: { is: string }) => {
  useEffect(() => {
    stage.shown.push(is)
    return () => void stage.shown.splice(stage.shown.indexOf(is), 1)
  }, [is])
  return null
}
const words = (all: string[]) => createElement('div', null, ...all.map((is) => createElement(Word, { key: is, is })))
const usePress = (retry: () => void) => useEffect(() => void Object.assign(stage, { press: retry }))
const Home = () => {
  const { data, failed, retry } = useTrending()
  usePress(retry)
  return words(failed ? ['error'] : (data?.groups.map((group) => group.name) ?? ['loading']))
}
const Phone = () => {
  const lists = useGroupLists({ trending: undefined, trendingFailed: true, seen: true, held: null })
  usePress(lists.again)
  return words(lists.discoverFailed ? ['error'] : lists.discoverWaits ? ['loading'] : [...lists.yours, ...lists.discover.map(({ group }) => group)].map((group) => group.name))
}

let cookie: string | null = null
let failure: (() => Response) | null = null
let openGroup = 'open'
const group = (name: string, mine: boolean) => ({ name, slug: name, title: name, badge: 'AB', color: '#112233', about: '', members: 3, mine, public: true, adult: false, channels: [], muted: [] })
const own = () => (cookie ? [group(`${cookie}s`, true)] : [])
const answers = (path: string) => (path === '/api/explore' ? { yours: own(), discover: [group(openGroup, false)], groups_per_owner: 2 } : { updated_at: 1, groups: [...own(), group('open', false)] })
const isList = (path: string) => path === '/api/explore' || path === '/api/groups/trending'
stage.holds = /^\/api\/(explore|groups\/trending)$/
stage.answer = (path) => (isList(path) ? (failure ?? says(200, answers(path))) : says(200, path === '/api/me' && cookie ? { id: cookie, name: cookie } : {}))
const asks = () => stage.asks.filter((ask) => isList(ask.path))
const drawn = () => [...stage.shown].sort()
const be = (name: string | null) => {
  cookie = name
  store.set(meAtom, name)
}
const back = async () => {
  await see('hidden')
  await see('visible')
  dispatchEvent(new Event('visibilitychange'))
}
const lists = () => (cookie ? [`${cookie}s`, 'open'] : ['open'])
const open = async (at: string) => {
  await openPage(at, { '/groups': ExplorePage, '/home': Home, '/phone': Phone })
  await pass(150)
}
const fail = async (at: string, how = down) => {
  failure = how
  await open(at)
  await pass(4_000)
  assert.deepEqual(drawn(), ['error'])
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  failure = null
  openGroup = 'open'
  stage.line = null
  stage.hangs = false
  stage.reports.length = 0
  be(null)
})
afterEach(async () => {
  leave()
  await pass(11_000)
  assert.deepEqual(stage.shown, [])
  be(null)
  forgetMyServers()
  queryClient.clear()
  stage.asks.length = 0
})

const PAGES = [
  ['the groups page', '/groups'],
  ['the groups of home', '/home'],
  ['the groups of home on a phone', '/phone']
] as const

for (const [what, at] of PAGES.slice(0, 2))
  test(`only the first two asks for ${what} are reported`, async () => {
    let broken = 0
    await fail(at, () => says(500, { error: `${at} broke ${(broken += 1)}` }))
    await pass(60_000)
    assert.ok(broken > 5)
    assert.equal(stage.reports.length, 2)
  })

for (const [what, at] of PAGES) {
  for (const who of [null, 'ann'])
    test(`${what} opened ${who ? 'by a member' : 'signed out'} in a break come by themselves, and the words stay while they are asked for`, async () => {
      be(who)
      await fail(at)
      for (let i = 0; i < 40; i++) {
        await pass(250)
        assert.deepEqual(drawn(), ['error'])
      }
      failure = null
      await pass(25_000)
      assert.deepEqual(drawn(), lists())
    })

  for (const [why, fails] of FAILURES)
    test(`${what} are asked for again after ${why}`, async () => {
      await fail(at, fails)
      failure = null
      await pass(5_000)
      assert.deepEqual(drawn(), ['open'])
    })

  for (const status of [403, 404])
    test(`${what} refused with a ${status} are not asked for again and again`, async () => {
      await fail(at, () => says(status, { error: 'no' }))
      const asked = asks().length
      link(false)
      link(true)
      await pass(50_000)
      assert.equal(asks().length, asked)
      assert.deepEqual(drawn(), ['error'])
    })

  test(`in a long outage ${what} are asked for ever less often`, async () => {
    await fail(at)
    stage.asks.length = 0
    await pass(600_000)
    const waits = asks().slice(1).map((ask, i) => ask.at - asks()[i]!.at)
    assert.ok(waits.length < 28 && waits.slice(-10).every((wait) => wait >= 29_000), waits.join(' '))
  })

  test(`a hidden tab does not ask for ${what}, and does when it is seen again`, async () => {
    await fail(at)
    await see('hidden')
    await pass(60_000)
    const hidden = asks().length
    await pass(180_000)
    assert.equal(asks().length, hidden)
    failure = null
    await see('visible')
    await pass(2_100)
    assert.deepEqual(drawn(), ['open'])
    assert.equal(asks().length, hidden + 1)
  })

  test(`leaving ${what} ends the asks, also with one running`, async () => {
    await fail(at)
    const held = hold()
    await pass(6_000)
    assert.equal(held.length, 1)
    const before = asks().length
    go('/')
    await release(held)
    link(false)
    link(true)
    focus()
    await pass(120_000)
    assert.equal(asks().length, before)
  })

  for (const [how, was, now] of [
    ['signing out', 'ann', null],
    ['signing in', null, 'ann'],
    ['switching accounts', 'ann', 'bob']
  ] as const) {
    test(`${how} while ${what} wait shows only the new account's list`, async () => {
      be(was)
      await fail(at)
      be(now)
      await pass(5_000)
      assert.deepEqual(drawn(), ['error'], 'the refresh fails too')
      failure = null
      await pass(35_000)
      assert.deepEqual(drawn(), lists())
    })

    test(`${how} with an ask for ${what} still running never shows its answer`, async () => {
      be(was)
      await fail(at)
      failure = null
      const held = hold()
      await pass(6_000)
      assert.ok(held.length > 0)
      stage.line = null
      const old = lists()
      be(now)
      await release(held)
      for (let i = 0; i < 100; i++) {
        await pass(50)
        for (const name of old) if (!lists().includes(name)) assert.ok(!stage.shown.includes(name), name)
      }
      await pass(35_000)
      assert.deepEqual(drawn(), lists())
    })
  }
}

for (const at of ['/home', '/phone'])
  test(`the try again button of ${at} asks at once and leaves one row of asks`, async () => {
    await fail(at)
    await pass(60_000)
    const before = asks().length
    failure = null
    stage.press()
    await pass(150)
    assert.equal(asks().length, before + 1)
    assert.deepEqual(drawn(), ['open'])
  })

test('groups on screen stay when a later ask fails', async () => {
  await open('/home')
  failure = down
  stage.asks.length = 0
  await pass(125_000)
  assert.deepEqual(drawn(), ['open'])
  assert.equal(asks().length, 4)
})

test('joining a group is not undone by the asks of the break before it', async () => {
  be('ann')
  await fail('/groups')
  failure = null
  await pass(25_000)
  await joinGroup('open')
  await pass(1_000)
  assert.deepEqual(drawn(), ['anns', 'open'])
})

const REFRESHES = [
  ['returning to the tab with the groups page drawn', '/groups', back, ['error', 'open'], ['new']],
  ['returning to the tab with the groups of home on a phone drawn', '/phone', back, ['open'], ['new']],
  ['signing in with the groups page drawn', '/groups', () => be('ann'), ['error', 'open'], ['anns', 'new']],
  ['signing in with the groups of home on a phone drawn', '/phone', () => be('ann'), ['error'], ['anns', 'new']]
] as const

for (const [what, at, act, during, after] of REFRESHES) {
  const broken = async (how = down) => {
    await open(at)
    await pass(15_000)
    assert.deepEqual(drawn(), ['open'])
    failure = how
    stage.asks.length = 0
    await act()
    await pass(3_000)
    assert.deepEqual(drawn(), during)
    assert.ok(asks().length >= 2)
  }
  const works = () => {
    failure = null
    openGroup = 'new'
  }

  test(`${what} in a short break: the list comes by itself and what is drawn stays until then`, async () => {
    await broken()
    for (let i = 0; i < 40; i++) {
      await pass(250)
      assert.deepEqual(drawn(), during)
    }
    works()
    await pass(25_000)
    assert.deepEqual(drawn(), after)
    const asked = asks().length
    await pass(300_000)
    assert.equal(asks().length, asked)
  })

  for (const [why, fails] of FAILURES)
    test(`${what}: asked for again after ${why}`, async () => {
      await broken(fails)
      works()
      await pass(10_000)
      assert.deepEqual(drawn(), after)
    })

  for (const status of [401, 403, 404, 429])
    test(`${what}: a ${status} is not asked for again and again`, async () => {
      await open(at)
      await pass(15_000)
      failure = () => says(status, { error: 'no' })
      stage.asks.length = 0
      await act()
      await pass(3_000)
      const asked = asks().length
      assert.ok(asked > 0)
      await pass(300_000)
      assert.equal(asks().length, asked)
    })

  test(`${what}: a long outage is asked about ever less often`, async () => {
    await broken()
    stage.asks.length = 0
    await pass(600_000)
    const waits = asks().slice(1).map((ask, i) => ask.at - asks()[i]!.at)
    assert.ok(waits.length > 15 && waits.length < 28 && waits.slice(-10).every((wait) => wait >= 29_000), waits.join(' '))
    assert.deepEqual(drawn(), during)
  })

  test(`${what}: a hidden tab does not ask, and does when it is seen again`, async () => {
    await broken()
    await see('hidden')
    await pass(60_000)
    const hidden = asks().length
    await pass(180_000)
    assert.equal(asks().length, hidden)
    works()
    await see('visible')
    await pass(2_100)
    assert.deepEqual(drawn(), after)
    assert.equal(asks().length, hidden + 1)
  })

  test(`${what}: leaving ends the asks`, async () => {
    await broken()
    go('/')
    await pass(1_000)
    const left = asks().length
    focus()
    await pass(120_000)
    assert.equal(asks().length, left)
  })

  test(`${what}: signing out while it waits shows only the public list`, async () => {
    await broken()
    be('bob')
    await pass(1_000)
    be(null)
    works()
    for (let i = 0; i < 700; i++) {
      await pass(50)
      assert.ok(!stage.shown.some((name) => name.endsWith('s')), drawn().join())
    }
    assert.deepEqual(drawn(), ['new'])
  })
}

for (const at of ['/groups', '/phone'])
  for (const [how, was, now] of [
    ['signing out', 'ann', null],
    ['signing in', null, 'ann'],
    ['switching accounts', 'ann', 'bob']
  ] as const)
    test(`${how} on ${at} while a failed refresh is asked for again never shows the other account's list`, async () => {
      be(was)
      await open(at)
      await pass(15_000)
      const old = lists()
      assert.deepEqual(drawn(), old)
      failure = down
      await back()
      await pass(3_000)
      failure = null
      const held = hold()
      await pass(6_000)
      assert.equal(held.length, 1)
      stage.line = null
      be(now)
      await release(held)
      for (let i = 0; i < 700; i++) {
        await pass(50)
        for (const name of old) if (!lists().includes(name)) assert.ok(!stage.shown.includes(name), name)
      }
      assert.deepEqual(drawn(), lists())
    })

test('a page left in a break and opened again soon asks until the list is in', async () => {
  await open('/phone')
  failure = down
  be('ann')
  await pass(3_000)
  go('/')
  await pass(1_000)
  go('/phone')
  await pass(3_000)
  assert.deepEqual(drawn(), ['error'])
  failure = null
  await pass(25_000)
  assert.deepEqual(drawn(), ['anns', 'open'])
})

test('a mark on a drawn group in a break does not end the asks', async () => {
  await open('/groups')
  failure = down
  be('ann')
  await pass(3_000)
  event({ kind: 'frame', frame: { type: 'group', what: 'adult', group: 'open', adult: true } })
  await pass(1_000)
  assert.deepEqual(drawn(), ['error'])
  failure = null
  await pass(25_000)
  assert.deepEqual(drawn(), ['anns', 'open'])
})

test('a groups page whose refresh works asks once for each return', async () => {
  await open('/groups')
  await pass(15_000)
  stage.asks.length = 0
  await back()
  await pass(300_000)
  assert.equal(asks().length, 1)
  assert.deepEqual(drawn(), ['open'])
})
