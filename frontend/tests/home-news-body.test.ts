import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const { newsSlug, newsPath, newsNamed, findNews } = await import('../src/app/home/news-slug.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

test('news slugs are url safe', () => {
  assert.equal(newsSlug('testing news'), 'testing-news')
  assert.equal(newsSlug('  Hello, PPL!! v2 '), 'hello-ppl-v2')
  assert.equal(newsSlug('héllo wörld'), 'h-llo-w-rld')
  assert.equal(newsSlug('🎉'), '')
  assert.ok(newsSlug('a'.repeat(300)).length <= 80)
})

test('a news post opens by its clean slug, even an old one with spaces', () => {
  const old = { id: 'fcd336e0', slug: 'testing news' }
  assert.equal(newsPath(old), '/news#testing-news')
  assert.equal(newsPath({ id: 'abc', slug: '🎉' }), '/news#abc')
  assert.equal(findNews([old], 'testing-news'), old)
  assert.equal(findNews([old], 'testing news'), old)
  assert.equal(findNews([old], 'fcd336e0'), old)
  assert.equal(findNews([old], 'testing'), undefined)
  assert.equal(findNews([old], '---'), undefined)
  const exact = { id: 'b', slug: 'testing-news' }
  assert.equal(findNews([old, exact], 'testing-news'), exact)
})

test('an address names its news after the # or, in an old link, as a page', () => {
  const named = (to: string) => newsNamed(new URL(to, 'http://local'))
  assert.equal(named('/news#testing-news'), 'testing-news')
  assert.equal(named('/news/#testing-news'), 'testing-news')
  assert.equal(named('/news/testing%20news'), 'testing news')
  assert.equal(named('/news/testing-news/?a=1#x'), 'testing-news')
  assert.equal(named('/news/%E0%A4%A'), '%E0%A4%A')
  for (const none of ['/news', '/news/', '/news?a=1', '/news/a/b', '/newsletter#a', '/board/tech#p4']) assert.equal(named(none), '', none)
})

test('home news cards show the body through the markdown renderer, never html', () => {
  const feed = read('app/home/boards-feed.tsx')
  assert.match(feed, /<span className=\{CUT\}>\s*<NewsWords body=\{item\.body\}/)
  assert.match(feed, /to=\{newsPath\(item\)\}/)
  assert.match(feed, /no news yet/)
  const list = read('app/home/NewsWindow.tsx')
  assert.match(list, /<NewsRow[\s\S]*post=\{post\}/)
  assert.match(list, /no news yet/)
  const text = read('app/home/news-text.tsx')
  assert.match(text, /siteMarkdownToHtml/)
  for (const file of ['app/home/news-text.tsx', 'app/home/NewsLog.tsx', 'app/home/NewsWindow.tsx', 'app/home/boards-feed.tsx']) {
    assert.doesNotMatch(read(file), /dangerouslySetInnerHTML|innerHTML/)
  }
  assert.match(read('router.tsx'), /element: <HomePage \/>,\s*children: \[[^\]]*path: '\/news\/:slug\?'/)
})
