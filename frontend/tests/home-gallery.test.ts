import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { FeedPost } from '../src/contracts/model.ts'

await import('./alias.ts')

const { galleryItems, galleryPosts } = await import('../src/app/home/gallery-rows.ts')

const clip = (name: string | null) => ({ kind: 'video' as const, name: 'clip', size: 5_000_000, src: '/v', ...(name && { poster: name }) })
const post = (postId: number, images: string[] = [], more: Partial<FeedPost> = {}) =>
  ({ postId, board: 'tech', slug: 'a', subject: 'a', kind: 'reply', text: '', images: images.map((src) => ({ id: src, src })), file: null, reply: null, at: postId, closed: false, sunk: false, ...more }) as FeedPost
const none = () => false

test('the newest pictures come first, in the order of their post, a video by its still', () => {
  const items = galleryItems([post(9, ['a', 'b'], { file: clip('s'), fileAt: 1 }), post(8, ['c']), post(7, [], { file: clip(null) })], none)
  assert.deepEqual(items.map(({ src, video, post: { postId } }) => [src, video, postId]), [['a', false, 9], ['s', true, 9], ['b', false, 9], ['c', false, 8], [null, true, 7]])
})

test('a picture that is gone leaves its place to the next', () => {
  assert.deepEqual(galleryItems([post(9, ['a', 'b']), post(8, ['c'])], (src) => src === 'a').map(({ src }) => src), ['b', 'c'])
})

test('the same picture in two posts is two tiles with keys of their own', () => {
  const items = galleryItems([post(9, ['a']), post(8, ['a'])], none)
  assert.deepEqual([items.length, new Set(items.map(({ key }) => key)).size], [2, 2])
})

test('a post from the live line joins once at the front, and an older one the api left out does not', () => {
  const listed = [post(20, ['x']), post(10, ['y'])]
  const feed = [post(23, ['new']), post(22), post(21, [], { file: clip('s') }), post(20, ['x']), post(15, ['held back'])]
  assert.deepEqual(galleryPosts(listed, feed).map(({ postId }) => postId), [23, 21, 20, 10])
  assert.deepEqual(galleryPosts([], feed).map(({ postId }) => postId), [23, 21, 20, 15])
})
