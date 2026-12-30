import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, FAILURES, focus, go, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/\/Button\.tsx$/, `export const buttonClassName = () => ''; export const Button = ({ children, onClick, disabled }) => { if (children === 'try again') globalThis.stage.press = () => disabled || onClick(); return shows(children === 'try again' ? children + (disabled ? ' (off)' : '') : null) }`],
    [/\/Skeleton\.tsx$/, `export const Bone = () => null; export const Skeleton = () => shows('loading')`],
    [/\/news-text\.tsx$/, `export const NewsBody = ({ body }) => shows('row ' + body)`],
    [/\/news-words\.tsx$/, `export const NewsWords = ({ body }) => shows('row ' + body)`],
    [/\/ThreadPreviewCard\.tsx$/, 'export const ThreadPreviewCard = ({ children }) => children ?? null'],
    [/\/NewsPreviewCard\.tsx$/, 'export const useNewsPreviewAhead = () => undefined; export const NewsPreviewCard = ({ children }) => children ?? null'],
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => children'],
    [/\/(Tooltip|ExternalLink|clock|lead-thumb)\.tsx$/, 'const none = () => null; export { none as ExternalLink, none as Ago, none as LastPost, none as LeadThumb }; export const useNow = () => Date.now(); export const Tooltip = ({ children }) => children ?? null']
  ],
  '/news'
)

const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { NewsPage } = await import('../src/app/home/NewsPage.tsx')
const { NewsPostPage } = await import('../src/app/home/NewsPostPage.tsx')
const { SiteNews } = await import('../src/app/home/boards-feed.tsx')

let failure: (() => Response) | null = null
let edition = 1
const post = (slug: string) => ({ id: slug, slug, title: slug, body: `${slug} ${edition}`, href: null, publishedAt: '2026-01-01T00:00:00Z' })
stage.holds = /^\/api\/news/
stage.answer = (path) => {
  if (!path.startsWith('/api/news')) return says(200, {})
  if (failure) return failure
  const slug = path.split('/')[3]
  if (slug === 'none') return says(404, { error: 'no such news' })
  return says(200, slug ? { post: post(slug) } : { posts: [post('one')] })
}
const asks = () => stage.asks.filter((ask) => ask.path.startsWith('/api/news'))
const gaps = () => asks().slice(1).map((ask, i) => ask.at - asks()[i]!.at)
const open = async (at: string) => {
  await openPage(at, { '/news': NewsPage, '/news/:slug': NewsPostPage, '/home': SiteNews })
  await pass(150)
}
const fail = async (at: string) => {
  failure = down
  await open(at)
  await pass(4_000)
  assert.deepEqual(stage.shown, ['try again'])
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  failure = null
  edition = 1
  stage.line = null
  stage.hangs = false
  stage.reports.length = 0
  store.set(meAtom, 'ann')
})
afterEach(async () => {
  leave()
  await pass(1_000)
  assert.deepEqual(stage.shown, [])
  queryClient.clear()
  stage.asks.length = 0
})

test('only the asks of the first load are reported', async () => {
  failure = () => says(500, { error: `broke ${asks().length}` })
  await open('/news')
  await pass(4_000)
  const first = stage.reports.length
  await pass(60_000)
  assert.ok(asks().length > 5)
  assert.equal(stage.reports.length, first)
})

const PAGES = [
  ['the news', '/news', 'row one 1'],
  ['the news on home', '/home', 'row one 1'],
  ['a news post', '/news/one', 'row one 1']
] as const

for (const [what, at, wanted] of PAGES) {
  test(`${what} opened while the api is away shows by itself once it is back`, async () => {
    await fail(at)
    for (let i = 0; i < 40; i++) {
      await pass(250)
      assert.deepEqual(stage.shown, ['try again'], 'the words and the button stay while it asks')
    }
    failure = null
    await pass(25_000)
    assert.deepEqual(stage.shown, [wanted])
    const asked = asks().length
    await pass(120_000)
    assert.equal(asks().length, asked, 'an answered page is left alone')
  })

  test(`${what} is asked for once when it answers`, async () => {
    await open(at)
    assert.deepEqual(stage.shown, [wanted])
    link(false)
    link(true)
    await pass(50_000)
    const lists = asks().filter((ask) => ask.path === '/api/news').length
    assert.equal(lists, 1)
    assert.equal(asks().length - lists, at === '/news/one' ? 1 : 0)
  })

  for (const [why, fails] of FAILURES)
    test(`${what} is asked for again after ${why}`, async () => {
      failure = fails
      await open(at)
      await pass(4_000)
      assert.deepEqual(stage.shown, ['try again'])
      failure = null
      await pass(3_000)
      assert.deepEqual(stage.shown, [wanted])
    })

  for (const [status, fails] of [['403', () => says(403, { error: 'no' })], ['429', () => says(429, { error: 'slow down', retry_after: 1 })]] as const)
    test(`${what} refused with a ${status} is not asked for again, and the button still asks`, async () => {
      failure = fails
      await open(at)
      await pass(4_000)
      const asked = asks().length
      link(false)
      link(true)
      await pass(120_000)
      assert.equal(asks().length, asked)
      assert.deepEqual(stage.shown, ['try again'])
      failure = null
      stage.press()
      await pass(150)
      assert.deepEqual(stage.shown, [wanted])
    })

  test(`the button of ${what} asks at once and leaves one row of asks`, async () => {
    await fail(at)
    await pass(60_000)
    const held = hold()
    await pass(31_000)
    assert.equal(held.length, 1)
    const before = asks().length
    stage.press()
    await pass(150)
    assert.equal(asks().length, before + 1)
    assert.deepEqual(stage.shown, ['loading'].slice(at === '/home' ? 1 : 0))
    failure = null
    edition = 2
    stage.line = null
    held.splice(1).forEach((next) => next())
    await pass(150)
    await pass(4_000)
    assert.deepEqual(stage.shown, [wanted.replace('1', '2')])
    await release(held)
    assert.deepEqual(stage.shown, [wanted.replace('1', '2')], 'the older answer changes nothing')
    const asked = asks().length
    await pass(120_000)
    assert.equal(asks().length, asked)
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

  for (const next of [null, 'bob'])
    test(`${what} waits on and comes back when ${next ? 'accounts are switched' : 'someone signs out'}`, async () => {
      await fail(at)
      store.set(meAtom, next)
      await pass(5_000)
      assert.deepEqual(stage.shown, ['try again'])
      failure = null
      await pass(25_000)
      assert.deepEqual(stage.shown, [wanted])
    })
}

test('a news post nobody wrote is asked for once', async () => {
  await open('/news/none')
  link(false)
  link(true)
  await pass(120_000)
  assert.equal(asks().length, 1)
  assert.deepEqual(stage.shown, [])
})

test('a news post that turns out to be missing once the api is back is an answer', async () => {
  await fail('/news/none')
  failure = null
  await pass(25_000)
  assert.deepEqual(stage.shown, [])
  const asked = asks().length
  await pass(120_000)
  assert.equal(asks().length, asked)
})

test('the waits grow to 30 seconds and differ from tab to tab', async () => {
  const chance = mock.method(Math, 'random', () => 0)
  const runs: number[][] = []
  for (const random of [0, 0.9]) {
    chance.mock.mockImplementation(() => random)
    await fail('/news')
    stage.asks.length = 0
    await pass(600_000)
    runs.push(gaps())
    leave()
    queryClient.clear()
  }
  chance.mock.restore()
  for (const waits of runs) {
    for (let i = 1; i < waits.length; i++) assert.ok(waits[i]! >= waits[i - 1]!, waits.join(' '))
    assert.ok(waits.at(-1)! >= 30_000 && waits.at(-1)! <= 31_000, waits.join(' '))
    assert.ok(waits.length < 28, String(waits.length))
  }
  assert.ok(runs[1]![1]! > runs[0]![1]! * 1.3)
})

test('the link coming back asks at once, also when it came during an ask that fails', async () => {
  await fail('/news')
  await pass(120_000)
  const before = asks().length
  link(false)
  const held = hold()
  await pass(31_000)
  assert.equal(asks().length, before + 1)
  link(true)
  failure = null
  await release(held)
  await pass(2_100)
  assert.deepEqual(stage.shown, ['row one 1'])
  assert.equal(asks().length, before + 2)
})

test('a hidden page does not ask, and does when it is seen again', async () => {
  await fail('/news')
  await see('hidden')
  await pass(60_000)
  const hidden = asks().length
  await pass(120_000)
  assert.equal(asks().length, hidden)
  failure = null
  await see('visible')
  await pass(2_100)
  assert.deepEqual(stage.shown, ['row one 1'])
  assert.equal(asks().length, hidden + 1)
})

test('an ask nobody answers is given up and asked again', async () => {
  await fail('/news')
  stage.hangs = true
  failure = null
  await pass(5_000)
  const asked = asks().length
  stage.hangs = false
  await pass(20_000)
  assert.equal(asks().length, asked)
  await pass(25_000)
  assert.deepEqual(stage.shown, ['row one 1'])
})

test('another post ends the asks for the first, whose late answer never shows', async () => {
  await fail('/news/one')
  failure = null
  const held = hold()
  await pass(6_000)
  assert.equal(held.length, 1)
  stage.line = null
  failure = down
  go('/news/two')
  await pass(150)
  await release(held)
  await pass(4_000)
  assert.deepEqual(stage.shown, ['try again'])
  const ones = asks().filter((ask) => ask.path.endsWith('/one')).length
  failure = null
  await pass(25_000)
  assert.deepEqual(stage.shown, ['row two 1'])
  assert.equal(asks().filter((ask) => ask.path.endsWith('/one')).length, ones)
})

test('from home to the news page while it waits stays one row of asks', async () => {
  await fail('/home')
  go('/news')
  await pass(150)
  await pass(4_000)
  assert.deepEqual(stage.shown, ['try again'])
  await pass(120_000)
  stage.asks.length = 0
  await pass(62_000)
  assert.ok(asks().length <= 3, String(asks().length))
  failure = null
  await pass(31_000)
  assert.deepEqual(stage.shown, ['row one 1'])
})

test('news on screen stays when a later ask fails', async () => {
  await open('/news')
  failure = down
  void queryClient.invalidateQueries({ queryKey: ['site-news'] })
  await pass(10_000)
  assert.deepEqual(stage.shown, ['row one 1'])
})
