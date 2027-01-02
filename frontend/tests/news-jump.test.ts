import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { go, leave, link, openPage, pass, says, setStage, stage } from './fake-page.ts'

await setStage(
  [[/\/boards-feed\.tsx$/, `import { useQuery } from '@tanstack/react-query'; import { getSiteNews } from '@/contracts/get-site-news'; export const useSiteNews = () => { const { data, isPending } = useQuery({ queryKey: ['site-news'], queryFn: () => getSiteNews() }); return { posts: data?.posts ?? [], next: data?.next ?? null, loading: isPending, failed: false } }`]],
  '/news'
)

const { createElement, useEffect, useLayoutEffect } = await import('react')
const { useLocation, useNavigationType } = await import('react-router-dom')
const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { useNewsAddress, useNewsJump } = await import('../src/app/home/news-jump.ts')
const { useNewsPages } = await import('../src/app/home/news-pages.ts')

const HIGH = 400
const HEAD = 100
const VIEW = 600
const MARGIN = 20
const names = ['one', 'two words', 'three', 'four', 'five', 'six']
const post = (slug: string, i: number) => ({ id: `id-${i}`, slug, title: slug, body: `body ${slug}`, publishedAt: 1_700_000_000_000 - i })
const posts = names.map(post)
let listed = posts
let size = 8
let late = 0
let moves: string[] = []
let at = ''
let drawn: typeof posts = []
const searches: string[] = []
const heard: ((e: object) => void)[] = []

class Fake {
  constructor(more: object) {
    Object.assign(this, more)
  }
}
const placeOf = (i: number) => i * HIGH + (i > 0 ? late : 0)
const ROOM = () => Math.max(0, placeOf(drawn.length) - VIEW)
const box = Object.assign(new EventTarget(), {
  scrollTop: 0,
  clientHeight: VIEW,
  getBoundingClientRect: () => ({ top: HEAD }),
  querySelector: (what: string) => (what === '#news-list' && drawn.length > 0 ? { offsetHeight: placeOf(drawn.length) } : null),
  querySelectorAll: () => drawn.map(({ id }, i) => new Fake({ dataset: { entry: id }, getBoundingClientRect: () => ({ top: HEAD + placeOf(i) - box.scrollTop }) })),
  scrollTo: ({ top, behavior }: { top: number; behavior: string }) => {
    moves.push(`${behavior} ${top}`)
    box.scrollTop = Math.max(0, Math.min(ROOM(), top))
  }
})
Object.defineProperty(box, 'scrollHeight', { get: () => placeOf(drawn.length) })
Object.assign(globalThis, {
  Element: Fake,
  getComputedStyle: () => ({ scrollMarginTop: `${MARGIN}px` }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 16),
  cancelAnimationFrame: clearTimeout,
  ResizeObserver: class {
    run: () => void
    constructor(run: () => void) {
      this.run = run
    }
    observe() {
      heard.push(this.run)
    }
    disconnect() {
      while (heard.includes(this.run)) heard.splice(heard.indexOf(this.run), 1)
    }
  }
})
const pane = { current: box as unknown as HTMLElement }
let current: string | undefined
const Window = () => {
  const { stay, sought } = useNewsAddress()
  const news = useNewsPages(sought)
  const shown = !news.loading && !(news.seeking && !news.missed)
  useLayoutEffect(() => {
    if (shown) drawn = news.posts as typeof posts
  }, [shown, news.posts])
  const marked = useNewsJump(pane, news.posts, shown, news.seeking)
  useEffect(() => {
    current = marked
    Object.assign(stage, { click: stay })
  }, [marked, stay])
  useEffect(() => () => {
    drawn = []
    box.scrollTop = 0
  }, [])
  return null
}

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
const News = () => [createElement(Here, { key: 'here' }), createElement(Window, { key: 'news' })] as never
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
const hand = (to?: number) => {
  box.dispatchEvent(new Event('wheel'))
  if (to === undefined) return
  box.scrollTop = to
  box.dispatchEvent(new Event('scroll'))
}
const top = (i: number) => Math.max(0, Math.min(ROOM(), placeOf(i) - MARGIN))

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
stage.answer = (_, search) => {
  searches.push(String(search))
  if (search.has('titles')) return says(200, { titles: listed.map(({ id, slug, title, publishedAt }) => ({ id, slug, title, publishedAt })) })
  const from = Number(search.get('before') ?? 0)
  const name = search.get('at')
  const found = name ? listed.findIndex(({ id, slug }) => id === name || slug === name) : -1
  const end = Math.max(from, found) + size
  return says(200, { posts: listed.slice(from, end), next: end < listed.length ? String(end) : null, ...(name ? { at: listed[found]?.id ?? null } : {}) })
}

beforeEach(() => {
  listed = posts
  size = 8
  searches.length = 0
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
    assert.equal(box.scrollTop, top(i))
    await visit(-1)
    assert.equal(at, '/home', 'back never lands on the old address')
    leave()
    queryClient.clear()
  }
})

test('a link waits for the list, and is there at once', async () => {
  stage.line = []
  await open('/news#three')
  assert.deepEqual(drawn, [])
  const held = stage.line
  stage.line = null
  moves = []
  held.forEach((next) => next())
  await pass(150)
  assert.deepEqual(moves, [`instant ${top(2)}`])
})

test('a slug that is not there opens the top and stays there', async () => {
  for (const gone of ['/news#gone', '/news/gone', '/news#%E0%A4%A', '/news/%E0%A4%A']) {
    await open(gone)
    assert.equal(box.scrollTop, 0, gone)
    assert.equal(drawn.length, names.length)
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
  assert.equal(await press('https://else.example/news/three'), false)
  assert.equal(at, '/news')
})

test('a link to all news inside a news adds no step', async () => {
  for (const [from, href] of [['/news#three', '/news'], ['/news#three', '/news/'], ['/news', '/news']] as const) {
    await open('/home')
    await visit(from)
    steps.length = 0
    assert.ok(await press(href))
    assert.equal(at, '/news')
    assert.ok(steps.every((step) => step.startsWith('REPLACE')), steps.join())
    await visit(-1)
    assert.equal(at, '/home')
    leave()
    queryClient.clear()
  }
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
  assert.equal(box.scrollTop, top(2))
  late = 250
  heard.forEach((run) => run())
  assert.equal(box.scrollTop, top(2))
  hand()
  late = 500
  heard.forEach((run) => run())
  assert.equal(box.scrollTop, top(2) - 250)
})

test('the news already in the address is jumped to again', async () => {
  await open('/news#three')
  hand(0)
  await press('/news#three')
  assert.equal(box.scrollTop, top(2))
  hand(0)
  await visit('/news#three')
  assert.equal(box.scrollTop, top(2))
})

test('a news that comes with a later read is still found, unless a hand scrolled first', async () => {
  for (const scrolled of [false, true]) {
    listed = posts.slice(0, 2)
    await open('/news#three')
    assert.equal(box.scrollTop, 0)
    if (scrolled) hand()
    listed = posts
    void queryClient.invalidateQueries({ queryKey: ['site-news'] })
    await pass(300)
    assert.equal(box.scrollTop, scrolled ? 0 : top(2))
    leave()
    queryClient.clear()
  }
})

test('a news far down is asked for by name, in one step, and then jumped to', async () => {
  listed = Array.from({ length: 40 }, (_, i) => post(`news-${i}`, i))
  await open('/news#news-20')
  assert.deepEqual(searches.filter((one) => one.includes('before')), ['limit=8&before=8&at=news-20'])
  assert.equal(box.scrollTop, top(20))
  assert.equal(current, 'id-20')
  await press('/news#news-35')
  assert.equal(searches.filter((one) => one.includes('before')).length, 2)
  assert.equal(box.scrollTop, top(35))
})

test('a name nobody knows is asked for once', async () => {
  listed = Array.from({ length: 40 }, (_, i) => post(`news-${i}`, i))
  await open('/news#gone')
  await pass(5_000)
  assert.equal(searches.filter((one) => one.includes('before')).length, 1)
  assert.equal(box.scrollTop, 0)
})

test('back to the window finds the place it was left at', async () => {
  await open('/news#two-words')
  hand(930)
  await pass(100)
  await visit('/home')
  box.scrollTop = 0
  await visit(-1)
  assert.equal(box.scrollTop, 930)
  assert.equal(at, '/news#two-words')
})
