import assert from 'node:assert/strict'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([[/\/boards-feed\.tsx$/, 'export const useSiteNews = () => ({})']], '/news')

const { isGone, railRows, withFirst, withOlder } = await import('../src/app/home/news-pages.ts')

const post = (n: number) => ({ id: `id-${n}`, slug: `news-${n}`, title: `news ${n}`, body: '', publishedAt: 1_000 - n })
const row = (n: number) => ({ id: `id-${n}`, slug: `news-${n}`, title: `news ${n}`, publishedAt: 1_000 - n })
const posts = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => post(from + i))
const ids = (list: readonly { id: string }[]) => list.map(({ id }) => Number(id.slice(3)))

test('older news go below the ones on screen, each once', () => {
  const held = { posts: posts(0, 8), next: 'a' }
  const more = withOlder(held, { posts: posts(7, 16), next: 'b' }, 'a')
  assert.deepEqual(ids(more.posts), ids(posts(0, 16)))
  assert.equal(more.next, 'b')
  assert.equal(withOlder(more, { posts: posts(8, 16), next: 'b' }, 'a'), more, 'an answer to an old ask changes nothing')
  assert.equal(withOlder(more, { posts: posts(16, 18) }, 'b').next, null)
})

test('an older page with nothing in it ends the list', () => {
  const first = { posts: posts(0, 8), next: 'a' }
  const held = withOlder(first, { posts: [], next: null }, 'a')
  assert.equal(held.next, null)
  const shown = withFirst(held, first)
  assert.equal(shown.next, null, 'the first page does not bring back the ask for older ones')
  assert.deepEqual(ids(shown.posts), ids(posts(0, 8)))
  assert.equal(withFirst(held, { posts: posts(-1, 7), next: 'b' }).next, null)
  assert.equal(withFirst(held, { posts: posts(-20, -12), next: 'y' }).next, 'y', 'a gap between the two starts over')
})

test('a new first page keeps the older news that follow it', () => {
  const held = { posts: posts(0, 24), next: 'c' }
  const fresh = withFirst(held, { posts: [post(-1), ...posts(0, 7)], next: 'x' })
  assert.deepEqual(ids(fresh.posts), [-1, ...ids(posts(0, 24))])
  assert.equal(fresh.next, 'c')
  const short = { posts: posts(0, 3), next: null }
  assert.equal(withFirst(held, short), short, 'nothing is older than a whole list')
  const far = { posts: posts(-40, -32), next: 'y' }
  assert.equal(withFirst(held, far), far, 'a gap between the two starts over')
  assert.equal(withFirst(null, short), short)
})

test('a news taken away from the first page is gone', () => {
  const held = { posts: posts(0, 24), next: 'c' }
  const fresh = withFirst(held, { posts: [...posts(0, 2), ...posts(3, 9)], next: 'x' })
  assert.deepEqual(ids(fresh.posts), [0, 1, ...ids(posts(3, 24))])
})

test('the list names all news, also those not loaded', () => {
  const titles = Array.from({ length: 30 }, (_, i) => row(i))
  assert.deepEqual(ids(railRows({ posts: posts(0, 8), next: 'a' }, titles)), ids(titles))
  assert.deepEqual(ids(railRows({ posts: posts(0, 8), next: null }, titles)), ids(posts(0, 8)))
  assert.deepEqual(ids(railRows({ posts: posts(0, 8), next: 'a' }, [])), ids(posts(0, 8)))
  assert.deepEqual(ids(railRows({ posts: posts(1, 8), next: 'a' }, titles)), ids(posts(1, 30)), 'a news deleted from the first page does not come back')
})

test('a news the api does not know is gone', () => {
  assert.equal(isGone({ posts: [], next: null }), true)
  assert.equal(isGone({ posts: posts(0, 3), at: null }), true)
  assert.equal(isGone({ posts: posts(0, 3), at: 'id-2' }), false)
  assert.equal(isGone({ posts: posts(0, 3), at: 'id-9' }), true)
})
