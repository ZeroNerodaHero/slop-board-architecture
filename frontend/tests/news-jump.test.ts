import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { go, leave, link, openPage, pass, says, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/\/Button\.tsx$/, `export const buttonClassName = () => ''; export const Button = () => null`],
    [/\/Skeleton\.tsx$/, `export const Bone = () => null; export const Skeleton = () => shows('loading')`],
    [/\/news-text\.tsx$/, `export const NewsBody = ({ body }) => shows(body)`],
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => { globalThis.stage.click = children.props.onClickCapture; return children }'],
    [/\/(Tooltip|clock|boards-feed)\.tsx$/, `import { useQuery } from '@tanstack/react-query'; import { getSiteNews } from '@/contracts/get-site-news'; export const useNow = () => Date.now(); export const Tooltip = ({ children }) => children ?? null; export const useSiteNews = () => { const { data, isPending } = useQuery({ queryKey: ['site-news'], queryFn: () => getSiteNews() }); return { posts: data?.posts ?? [], loading: isPending, failed: false } }`]
  ],
  '/news'
)

const { createElement, useEffect } = await import('react')
const { useLocation, useNavigationType } = await import('react-router-dom')
const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { NewsPage } = await import('../src/app/home/NewsPage.tsx')

const HIGH = 400
const HEAD = 100
const ROOM = 1700
const names = ['one', 'two words', 'three', 'four', 'five', 'six']
const posts = names.map((slug, i) => ({ id: `id-${i}`, slug, title: slug, body: `body ${slug}`, publishedAt: 1_700_000_000_000 - i }))
let shown = posts
let late = 0
let moves: string[] = []
let at = ''
const heard: ((e: object) => void)[] = []

class Fake {
  constructor(more: object) {
    Object.assign(this, more)
  }
}
const row = (id: string, i: number) => new Fake({ dataset: { entry: id }, getBoundingClientRect: () => ({ top: HEAD + i * HIGH + (i > 0 ? late : 0) - scrollY }) })
const scroll = ({ top, behavior }: { top: number; behavior: string }) => {
  moves.push(`${behavior} ${top}`)
  Object.assign(globalThis, { scrollY: top })
}
Object.assign(globalThis, {
  Element: Fake,
  scrollY: 0,
  innerHeight: 800,
  scrollTo: scroll,
  getComputedStyle: () => ({ scrollPaddingTop: '60px', scrollMarginTop: '0px', overflowY: '' }),
  ResizeObserver: class {
    run: () => void
    constructor(run: () => void) {
      this.run = run
    }
    observe() {
      heard.push(this.run)
    }
    disconnect() {
      heard.splice(heard.indexOf(this.run), 1)
    }
  }
})
const drawn = () => queryClient.getQueryData<{ posts: typeof posts }>(['site-news'])?.posts ?? []
Object.assign(document, {
  querySelector: (what: string) => (what === '#news-list' && drawn().length > 0 ? { offsetHeight: drawn().length * HIGH + late } : null),
  querySelectorAll: () => drawn().map(({ id }, i) => row(id, i))
})
Object.assign(document.documentElement, { scrollHeight: ROOM + 800 })

const steps: string[] = []
const Here = () => {
  const { pathname, hash } = useLocation()
  const how = useNavigationType()
  useEffect(() => {
    at = pathname + hash
    steps.push(`${how} ${at}`)
  }, [how, pathname, hash])
  return null
}
const News = () => [createElement(Here, { key: 'here' }), createElement(NewsPage, { key: 'news' })] as never
const open = async (where: string) => {
  await openPage(where, { '/news/:slug?': News, '/home': Here })
  await pass(150)
}
const visit = async (to: string | number) => {
  go(to as string)
  await pass(150)
}
const press = async (href: string, more: object = {}) => {
  let stopped = false
  const url = new URL(href, 'http://local')
  const target = new Fake({ closest: () => ({ origin: url.origin, pathname: url.pathname, hash: url.hash, target: '' }) })
  ;(stage as unknown as { click: (e: object) => void }).click({ target, button: 0, preventDefault: () => (stopped = true), ...more })
  await pass(150)
  return stopped
}
const hand = () => dispatchEvent(new Event('wheel'))
const top = (i: number) => Math.min(ROOM, HEAD + i * HIGH + (i > 0 ? late : 0) - 60)

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
stage.answer = () => says(200, { posts: shown })

beforeEach(() => {
  Object.assign(globalThis, { scrollY: 0 })
  shown = posts
  late = 0
  moves = []
  steps.length = 0
})
afterEach(async () => {
  leave()
  await pass(100)
  queryClient.clear()
  stage.line = null
})

test('an old link gives its place to the news in the list, whatever its spelling', async () => {
  for (const [old, right, i] of [['/news/three', '#three', 2], ['/news/id-2', '#three', 2], ['/news/two%20words', '#two-words', 1], ['/news/Two-Words/', '#two-words', 1]] as const) {
    await open('/home')
    await visit(old)
    assert.equal(at, `/news${right}`)
    assert.equal(scrollY, top(i))
    await visit(-1)
    assert.equal(at, '/home', 'back never lands on the old address')
    leave()
    queryClient.clear()
  }
})

test('a link waits for the list, and is there at once', async () => {
  stage.line = []
  await open('/news#three')
  assert.deepEqual([stage.shown, scrollY], [['loading'], 0])
  const held = stage.line
  stage.line = null
  moves = []
  held.forEach((next) => next())
  await pass(150)
  assert.deepEqual(moves, [`instant ${top(2)}`])
})

test('a slug that is not there opens the top and stays there', async () => {
  for (const gone of ['/news#gone', '/news/gone', '/news#%E0%A4%A', '/news/%E0%A4%A']) {
    Object.assign(globalThis, { scrollY: 900 })
    await open(gone)
    assert.equal(scrollY, 0, gone)
    assert.equal(stage.shown.length, names.length)
    leave()
    queryClient.clear()
  }
})

test('a press on a news glides there, names it in the address and adds no step', async () => {
  await open('/home')
  await visit('/news')
  moves = []
  for (const [href, i] of [['/news#three', 2], ['/news#two-words', 1], ['/news/one', 0]] as const) {
    assert.ok(await press(href))
    assert.equal(at, `/news${href.replace('/news', '').replace('/', '#')}`)
    assert.equal(moves.at(-1), `smooth ${top(i)}`)
  }
  assert.equal(moves.length, 3)
  assert.ok(steps.slice(2).every((step) => step.startsWith('REPLACE')), steps.join())
  await visit(-1)
  assert.equal(at, '/home')
})

test('a press for a new tab and a link to another page are left alone', async () => {
  await open('/news')
  assert.equal(await press('/news#three', { metaKey: true }), false)
  assert.equal(await press('/news#three', { button: 1 }), false)
  assert.equal(await press('/board/tech'), false)
  assert.equal(await press('/news'), false)
  assert.equal(await press('https://else.example/news/three'), false)
  assert.equal(at, '/news')
})

test('nothing glides with reduced motion', async () => {
  const wide = globalThis.matchMedia
  await open('/news')
  Object.assign(globalThis, { matchMedia: () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }) })
  await press('/news#three')
  Object.assign(globalThis, { matchMedia: wide })
  assert.equal(moves.at(-1), `instant ${top(2)}`)
})

test('the news stays in place when what is above it grows, until a hand scrolls', async () => {
  await open('/news#three')
  assert.equal(scrollY, top(2))
  late = 250
  heard.forEach((run) => run())
  assert.equal(scrollY, top(2))
  hand()
  late = 500
  heard.forEach((run) => run())
  assert.equal(scrollY, top(2) - 250)
})

test('the news already in the address is jumped to again', async () => {
  await open('/news#three')
  hand()
  Object.assign(globalThis, { scrollY: 0 })
  await press('/news#three')
  assert.equal(scrollY, top(2))
  hand()
  Object.assign(globalThis, { scrollY: 0 })
  await visit('/news#three')
  assert.equal(scrollY, top(2))
})

test('a news that comes with a later read is still found, unless a hand scrolled first', async () => {
  for (const scrolled of [false, true]) {
    shown = posts.slice(0, 2)
    await open('/news#three')
    assert.equal(scrollY, 0)
    if (scrolled) hand()
    shown = posts
    void queryClient.invalidateQueries({ queryKey: ['site-news'] })
    await pass(300)
    assert.equal(scrollY, scrolled ? 0 : top(2))
    leave()
    queryClient.clear()
  }
})
