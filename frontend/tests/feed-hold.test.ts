import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import type { FeedPost } from '../src/contracts/model.ts'

const DATA = 'export const FEED_MAX = 72; export const FRAMED = {}; export const COMES_BACK = {}; export const loadFeed = () => null; export const keepInGallery = () => undefined; export const boardKeys = { feed: ["feed"] }; export const useFeedEvents = (take, drop) => { globalThis.frames = { take, drop } };'

registerHooks({
  load(url, context, next) {
    return url.endsWith('/app/board/data.ts') ? { format: 'module', source: DATA, shortCircuit: true } : next(url, context)
  }
})
await import('./alias.ts')

const { setFeedHover, useHeldFeed } = await import('../src/app/home/feed-hold.ts')
const { dropFeedPost, prependFeed } = await import('../src/app/board/patch.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

const MAX = 72
const feed = ['feed']
type Feed = { posts: FeedPost[] }
const post = (postId: number, text = `post ${postId}`) => ({ postId, board: 'tech', slug: 'a', subject: 'a', kind: 'reply', text, images: [], reply: null, at: postId, closed: false, sunk: false }) as FeedPost
const shown = () => queryClient.getQueryData<Feed>(feed)!.posts

useHeldFeed()
const { frames } = globalThis as unknown as { frames: { take: (post: FeedPost) => void; drop: (postId: number) => void } }
const take = (one: FeedPost) => frames.take(one)
const drop = (postId: number) => {
  queryClient.setQueryData<Feed>(feed, (data) => dropFeedPost(data, postId))
  frames.drop(postId)
}

let all: FeedPost[] = []
const uncut = () => prependFeed({ posts: old }, all, MAX)!.posts
let old: FeedPost[] = []

beforeEach(() => {
  setFeedHover(false)
  all = []
  old = Array.from({ length: MAX }, (_, i) => post(1000 - i))
  queryClient.setQueryData<Feed>(feed, { posts: old })
})

test('posts that wait under a resting mouse do not pile up', () => {
  setFlagsFromString('--expose-gc')
  const clean = runInNewContext('gc') as () => void
  setFeedHover(true)
  const sent = Array.from({ length: 1000 }, (_, i) => {
    const one = post(2000 + i)
    take(one)
    return new WeakRef(one)
  })
  return new Promise<void>((done) => setImmediate(done)).then(() => {
    clean()
    const kept = sent.filter((one) => one.deref()).length
    assert.ok(kept >= MAX && kept <= MAX * 2, `${kept} of 1000 posts are kept`)
    assert.deepEqual(shown(), old, 'the list moves under the mouse')
    setFeedHover(false)
    assert.deepEqual(shown().map((one) => one.postId), Array.from({ length: MAX }, (_, i) => 2999 - i))
  })
})

for (const count of [0, 1, 71, 72, 73, 144, 145, 400])
  test(`after ${count} waiting posts the list is the one it always was`, () => {
    setFeedHover(true)
    for (let i = 0; i < count; i++) {
      const one = post(2000 + i)
      all = [one, ...all]
      take(one)
      if (i % 9 === 4) {
        const again = post(2000 + i - 3, 'told twice')
        all = [again, ...all]
        take(again)
      }
    }
    setFeedHover(false)
    assert.deepEqual(shown(), uncut())
  })

test('waiting posts that are removed leave no hole in the list', () => {
  setFeedHover(true)
  for (let i = 0; i < 400; i++) {
    const one = post(2000 + i)
    all = [one, ...all]
    take(one)
  }
  const gone = new Set([990, ...Array.from({ length: 50 }, (_, i) => 2399 - i)])
  for (const postId of gone) drop(postId)
  all = all.filter((one) => !gone.has(one.postId))
  old = old.filter((one) => !gone.has(one.postId))
  setFeedHover(false)
  assert.deepEqual(shown(), uncut())
  assert.equal(shown().at(-1)!.postId, 2278)
})
