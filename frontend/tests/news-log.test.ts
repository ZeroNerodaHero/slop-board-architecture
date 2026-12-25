import assert from 'node:assert/strict'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage(
  [
    [/\/HtmlView\.tsx$/, 'export const HtmlView = ({ html }) => html'],
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => children'],
    [/\/Tooltip\.tsx$/, 'export const Tooltip = ({ children }) => children'],
    [/\/(ExternalLink|lead-thumb|news-words)\.tsx$/, 'const none = () => null; export { none as ExternalLink, none as LeadThumb, none as NewsWords }'],
    [/\/boards-feed\.tsx$/, 'export const useSiteNews = () => ({ posts: [], loading: false, failed: false, retrying: false, retry() {}, ...globalThis.news })']
  ],
  '/news'
)

const { byMonth, newsAgo, newsDay, newsDayYear, newsMoment } = await import('../src/app/home/news-log.ts')
const { newsParts } = await import('../src/app/home/news-text.tsx')
const { siteMarkdownToHtml } = await import('../src/infra/markdown.ts')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter, Route, Routes } = await import('react-router-dom')
const { queryClient } = await import('../src/infra/query-client.ts')
const { NewsPage } = await import('../src/app/home/NewsPage.tsx')
const { NewsPostPage } = await import('../src/app/home/NewsPostPage.tsx')

const NOW = new Date(2026, 11, 24, 16, 12).getTime()
const local = (month: number, day: number, hour: number, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute).getTime()

test('the gutter writes the day, and the post page adds the year', () => {
  assert.equal(newsDay(local(12, 24, 14, 12)), 'dec 24')
  assert.equal(newsDay(local(1, 3, 0)), 'jan 3')
  assert.equal(newsDayYear(local(12, 24, 14, 12)), 'dec 24 2026')
  assert.equal(newsMoment(local(12, 9, 3, 8)), 'wed dec 9 2026, 03:08')
})

test('the age follows the day in the gutter', () => {
  const says = (at: number) => newsAgo(at, NOW)
  assert.equal(says(NOW + 5_000), 'just now')
  assert.equal(says(NOW - 59 * 60_000), '59 min ago')
  assert.equal(says(NOW - 61 * 60_000), '1 hour ago')
  assert.equal(says(local(12, 24, 14, 12)), '2 hours ago')
  assert.equal(says(local(12, 23, 19, 40)), '20 hours ago')
  assert.equal(says(local(12, 23, 9)), 'yesterday')
  assert.equal(says(local(12, 21, 11, 5)), '3 days ago')
  assert.equal(says(local(12, 19, 22, 31)), '5 days ago')
})

test('blank lines part a body, and a small heading stays apart from a big one', () => {
  assert.deepEqual(newsParts('# big\r\n## small\n- one\n\n \nlast'), ['# big\n### small\n- one', 'last'])
  assert.deepEqual(newsParts('### three\n##\n##tag\n\n'), ['### three\n##\n##tag'])
  assert.deepEqual(newsParts(' \n\n'), [])
  const body = '# a\none\ntwo\n\n- b\n\n1. c\n2. d\n\n\n> e\n**f**'
  assert.equal(newsParts(body).map(siteMarkdownToHtml).join(''), siteMarkdownToHtml(body))
})

const post = (id: string, at: number) => ({ id, slug: id, title: `title ${id}`, body: `body ${id}`, publishedAt: at })
const POSTS = [post('one', local(12, 24, 14)), post('two', local(12, 23, 9)), post('three', local(11, 30, 9))]

test('a numbered list counts on from its first typed number', () => {
  const drawn = (body: string) => newsParts(body).map(siteMarkdownToHtml).join('')
  assert.equal(drawn('1. a\n\n2. b\n\n3) c'), '<ol><li>a</li></ol><ol start="2"><li>b</li></ol><ol start="3"><li>c</li></ol>')
  assert.equal(drawn('3. a\n4. b'), '<ol start="3"><li>a</li><li>b</li></ol>')
  assert.equal(drawn('1. a\nmore\n2. b'), '<ol><li>a</li></ol><p>more</p><ol start="2"><li>b</li></ol>')
  assert.equal(drawn('1. a\n1. b'), '<ol><li>a</li><li>b</li></ol>')
  assert.equal(drawn('0. a'), '<ol start="0"><li>a</li></ol>')
})

test('the rail groups by month in order', () => {
  assert.deepEqual(byMonth(POSTS).map((group) => [group.month, group.posts.length]), [['dec 2026', 2], ['nov 2026', 1]])
})

const draw = (at: string) =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(MemoryRouter, { initialEntries: [at] }, createElement(Routes, null, createElement(Route, { path: '/news', element: createElement(NewsPage) }), createElement(Route, { path: '/news/:slug', element: createElement(NewsPostPage) })))
    )
  )
const count = (html: string, what: RegExp) => [...html.matchAll(what)].length

const list = (news: object) => {
  Object.assign(globalThis, { news })
  return draw('/news')
}

test('every state of the list is drawn in the gutter', () => {
  const loading = list({ loading: true })
  assert.match(loading, /id="news-loading"/)
  assert.equal(count(loading, /data-gutter/g), 4)
  assert.doesNotMatch(loading, /news-rail/)

  const empty = list({})
  assert.match(empty, /id="news-empty"[\s\S]*data-gutter[\s\S]*src="\/icon-512\.png"[\s\S]*no news yet/)
  assert.match(empty, /image-rendering:pixelated/)

  const full = list({ posts: POSTS })
  assert.equal(count(full, /data-entry=/g), 3)
  assert.equal(count(full, /before:bg-primaryBlue/g), 1)
  assert.match(full, /data-gutter[^>]*><span[^>]*>dec 24<\/span><span[^>]*><time/)
  assert.match(full, /body one/)
  assert.match(full, /id="news-rail"[\s\S]*latest[\s\S]*dec 2026[\s\S]*nov 2026/)

  const failed = list({ failed: true })
  assert.match(failed, /id="news-failed"[\s\S]*before:bg-decrease[\s\S]*data-gutter[\s\S]*just now[\s\S]*news did not load[\s\S]*id="news-retry"/)
})

test('a post sits in the gutter with newer and older', () => {
  assert.match(draw('/news/two'), /id="news-post-loading"[\s\S]*data-gutter/)
  queryClient.setQueryData(['site-news'], { posts: POSTS })
  const middle = draw('/news/two')
  assert.match(middle, /data-gutter[^>]*><span[^>]*>dec 23 2026</)
  assert.match(middle, /id="news-post-newer"[^>]*href="\/news\/one"|href="\/news\/one"[^>]*id="news-post-newer"/)
  assert.match(middle, /id="news-post-older"[^>]*href="\/news\/three"|href="\/news\/three"[^>]*id="news-post-older"/)
  assert.match(draw('/news/one'), /<button[^>]*id="news-post-newer"[^>]*disabled|<button[^>]*disabled[^>]*id="news-post-newer"/)
  assert.match(draw('/news/three'), /<button[^>]*id="news-post-older"[^>]*disabled|<button[^>]*disabled[^>]*id="news-post-older"/)
  queryClient.clear()
})
