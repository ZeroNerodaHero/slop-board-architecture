import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const { newsSlug, newsPath, newsLinkShown, findNews } = await import('../src/app/home/news-slug.ts')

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
  assert.equal(newsPath(old), '/news/testing-news')
  assert.equal(newsPath({ id: 'abc', slug: '🎉' }), '/news/abc')
  assert.equal(findNews([old], 'testing-news'), old)
  assert.equal(findNews([old], 'testing news'), old)
  assert.equal(findNews([old], 'fcd336e0'), old)
  assert.equal(findNews([old], 'testing'), undefined)
  assert.equal(findNews([old], '---'), undefined)
  const exact = { id: 'b', slug: 'testing-news' }
  assert.equal(findNews([old, exact], 'testing-news'), exact)
})

test('news links show their host or path', () => {
  assert.equal(newsLinkShown('https://www.example.com/a?b'), 'example.com')
  assert.equal(newsLinkShown('/board'), '/board')
})

test('home news cards show the body through the markdown renderer, never html', () => {
  const feed = read('app/home/boards-feed.tsx')
  assert.match(feed, /<span className=\{CELL\}>\s*<NewsPreview inline body=\{item\.body\}/)
  assert.match(feed, /to=\{newsPath\(item\)\}/)
  assert.match(feed, /no news yet/)
  const list = read('app/home/NewsPage.tsx')
  assert.match(list, /<NewsPreview body=\{item\.body\}/)
  assert.match(list, /no news yet/)
  const text = read('app/home/news-text.tsx')
  assert.match(text, /parsePost/)
  for (const file of ['app/home/news-text.tsx', 'app/home/NewsPostPage.tsx', 'app/home/NewsPage.tsx', 'app/home/boards-feed.tsx']) {
    assert.doesNotMatch(read(file), /dangerouslySetInnerHTML|innerHTML/)
  }
  assert.match(read('router.tsx'), /path: '\/news\/:slug'/)
})
