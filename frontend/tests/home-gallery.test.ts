import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { FeedPost } from '../src/contracts/model.ts'

await import('./alias.ts')

const { galleryFit, galleryItems, galleryPosts, sizeWords, totalsNow, totalsWords } = await import('../src/app/home/gallery-rows.ts')

const MB = 1024 * 1024
const clip = (name: string | null) => ({ kind: 'video' as const, name: 'clip', size: 5 * MB, src: '/v', ...(name && { poster: name }) })
const post = (postId: number, images: string[] = [], more: Partial<FeedPost> = {}) =>
  ({ postId, board: 'tech', slug: 'a', subject: 'a', kind: 'reply', text: '', images: images.map((src) => ({ id: src, src })), file: null, reply: null, at: postId, closed: false, sunk: false, ...more }) as FeedPost
const none = () => false
const spoken = (totals: Parameters<typeof totalsWords>[0]) => totalsWords(totals).map((part) => part.join(' ').trim()).join(' · ')

test('the newest pictures come first, in the order of their post, a video by its still', () => {
  const items = galleryItems([post(9, ['a', 'b'], { file: clip('s'), fileAt: 1 }), post(8, ['c']), post(7, [], { file: clip(null) })], none)
  assert.deepEqual(items.map(({ src, video, post: { postId } }) => [src, video, postId]), [['a', false, 9], ['s', true, 9], ['b', false, 9], ['c', false, 8], [null, true, 7]])
  assert.deepEqual(items[2]?.pictures.map(({ src }) => src), ['b', 'a', 's'], 'its preview starts with itself')
})

test('a picture that is gone leaves its place to the next', () => {
  assert.deepEqual(galleryItems([post(9, ['a', 'b']), post(8, ['c'])], (src) => src === 'a').map(({ src }) => src), ['b', 'c'])
})

test('a post from the live line joins once, and an older one the api left out does not', () => {
  const listed = [post(20, ['x']), post(10, ['y'])]
  const feed = [post(23, ['new']), post(22), post(20, ['x']), post(15, ['held back'])]
  assert.deepEqual(galleryPosts(listed, feed, 18).map(({ postId }) => postId), [23, 20, 10])
  assert.deepEqual(galleryPosts([], feed, 22).map(({ postId }) => postId), [23])
})

test('the totals go up with what came after they were counted', () => {
  const totals = { images: 412, videos: 23, bytes: 100 * MB, upTo: 20 }
  const posts = [post(22, ['a', 'b']), post(21, [], { file: clip('s') }), post(20, ['c'])]
  assert.deepEqual(totalsNow(totals, posts), { images: 414, videos: 24, bytes: 105 * MB, upTo: 20 })
  assert.equal(totalsNow({ ...totals, bytes: null }, posts)?.bytes, null)
  assert.equal(totalsNow(undefined, posts), null)
})

test('the totals in words', () => {
  assert.equal(spoken({ images: 412, videos: 23, bytes: 1.2 * 1024 * MB, upTo: 1 }), '412 images · 23 videos · 1.2 GB')
  assert.equal(spoken({ images: 1, videos: 1, bytes: null, upTo: 1 }), '1 image · 1 video')
  assert.equal(spoken({ images: 12_345, videos: 0, bytes: 20 * MB, upTo: 1 }), '12.3k images · 20 MB')
  assert.equal(spoken({ images: 0, videos: 0, bytes: 0, upTo: 0 }), '')
  assert.equal(spoken(null), '')
  assert.deepEqual([10, 900 * 1024, 999.6 * 1024, 9.96 * MB, 1023 * MB, 2048 * 1024 * MB].map(sizeWords), ['1 KB', '900 KB', '1.0 MB', '10 MB', '1.0 GB', '2.0 TB'])
})

test('a narrow line drops pictures first and never cuts the totals', () => {
  assert.equal(galleryFit(600, 200, 34), 6)
  assert.equal(galleryFit(212 + 3 * 38 - 4, 200, 34), 3)
  assert.equal(galleryFit(212 + 3 * 38 - 5, 200, 34), 2)
  assert.equal(galleryFit(200, 200, 34), 0)
  assert.equal(galleryFit(199, 200, 34), 0)
  assert.equal(galleryFit(300, 0, 34), 6)
})
