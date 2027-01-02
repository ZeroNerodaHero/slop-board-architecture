import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { GalleryPages } from '../src/app/board/gallery-pages.ts'
import type { FeedPost } from '../src/contracts/model.ts'

await import('./alias.ts')

const { addLive, dropLive, readGalleryPage, RETURN_ASKS } = await import('../src/app/board/gallery-pages.ts')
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
  assert.deepEqual(galleryPosts(listed, [], feed).map(({ postId }) => postId), [23, 21, 20, 10])
  assert.deepEqual(galleryPosts([], [], feed).map(({ postId }) => postId), [23, 21, 20, 15])
})

test('a live picture stays once the feed has moved on, in its place and once', () => {
  const listed = [post(20, ['x'])]
  const first = { posts: listed, next: null, readAt: 0, round: 1 }
  const kept = addLive([], [post(23, ['new']), post(22), post(19, ['old'])], first, 1)
  const live = kept.map((one) => one.post)
  assert.deepEqual(live.map(({ postId }) => postId), [23])
  assert.equal(addLive(kept, [post(23, ['new'])], first, 1), kept)
  assert.deepEqual(addLive(kept, [post(25, ['next'])], { ...first, round: 2 }, 2).map((one) => one.post.postId), [25])
  assert.deepEqual(galleryPosts(listed, live, [post(24, ['newer']), post(23, ['new'])]).map(({ postId }) => postId), [24, 23, 20])
  assert.deepEqual(galleryPosts(listed, live, []).map(({ postId }) => postId), [23, 20])
})

const PAGE = 4
const ids = (page: { posts: readonly FeedPost[] }) => page.posts.map(({ postId }) => postId)
const span = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, n) => from - n)
function server(newest: number, without: number[] = []) {
  const asked: (number | null)[] = []
  const all = span(newest, 1).filter((id) => !without.includes(id))
  const ask = async (before: number | null) => {
    asked.push(before)
    const rest = all.filter((id) => before === null || id < before)
    const shown = rest.slice(0, PAGE)
    return { posts: shown.map((id) => post(id, [`p${id}`])), next: rest.length > PAGE ? shown.at(-1)! : null }
  }
  return { asked, ask }
}
async function readAll(data: GalleryPages | undefined, most: number, ask: ReturnType<typeof server>['ask']): Promise<GalleryPages> {
  const read: GalleryPages = { pages: [], pageParams: [] }
  for (let before: number | null = null; read.pages.length < most; before = read.pages.at(-1)!.next) {
    if (read.pages.length > 0 && before === null) break
    read.pages.push((await readGalleryPage(data, before, 1, ask))!)
    read.pageParams.push(before)
  }
  return read
}

test('a return reads the first page again and keeps the others', async () => {
  const held = await readAll(undefined, 3, server(20).ask)
  for (const [newest, asks] of [[20, 1], [22, 1], [23, 1], [24, 2], [30, 3]]) {
    const { asked, ask } = server(newest)
    const now = await readAll(held, 3, ask)
    assert.deepEqual(now.pages.flatMap(ids), span(newest, 9), `${newest}`)
    assert.equal(asked.length, asks, `${newest}: ${asked.join()}`)
  }
})

test('a return takes along what was removed from the newest ones', async () => {
  const held = await readAll(undefined, 3, server(20).ask)
  const { asked, ask } = server(21, [19, 18])
  assert.deepEqual((await readAll(held, 3, ask)).pages.flatMap(ids), [21, 20, ...span(17, 9)])
  assert.equal(asked.length, 1)
})

test('pages held for long are read again down to the oldest one, however many came', async () => {
  const held = await readAll(undefined, 3, server(20).ask)
  const old = { ...held, pages: held.pages.map((page) => ({ ...page, readAt: page.readAt - 3_600_000 })) }
  const again = server(20)
  assert.deepEqual((await readAll(old, 3, again.ask)).pages.flatMap(ids), span(20, 9))
  assert.equal(again.asked.length, 3)
  for (const [newest, asks] of [[21, 4], [24, 4], [60, 13]]) {
    const many = server(newest)
    assert.deepEqual((await readAll(old, 3, many.ask)).pages.flatMap(ids), span(newest, 9), `${newest}`)
    assert.equal(many.asked.length, asks, `${newest}: ${many.asked.join()}`)
  }
  const fewer = server(21, [19, 14, 13])
  assert.deepEqual((await readAll(old, 3, fewer.ask)).pages.flatMap(ids), [21, 20, 18, 17, 16, 15, 12, 11, 10, 9])
  assert.deepEqual((await readAll(held, 3, server(60).ask)).pages.flatMap(ids), span(60, 9))
})

test('a short list that is answered whole is taken as it is', async () => {
  const held = await readAll(undefined, 3, server(6).ask)
  assert.deepEqual((await readAll(held, 3, server(6, [1, 2, 3]).ask)).pages.flatMap(ids), [6, 5, 4])
})

test('a return stops at 20 requests in all, over every page of the list', async () => {
  const held = await readAll(undefined, 3, server(20).ask)
  const old = { ...held, pages: held.pages.map((page) => ({ ...page, readAt: 0 })) }
  for (const data of [held, old]) {
    const { asked, ask } = server(400)
    assert.equal(await readGalleryPage(data, null, 2, ask), null)
    assert.equal(asked.length, RETURN_ASKS)
    assert.equal(RETURN_ASKS, 20)
  }
  const { asked, ask } = server(20)
  const budget = { left: 2 }
  assert.ok(await readGalleryPage(old, null, 2, ask, budget))
  assert.ok(await readGalleryPage(old, old.pageParams[1]!, 2, ask, budget))
  assert.equal(await readGalleryPage(old, old.pageParams[2]!, 2, ask, budget), null)
  assert.equal(asked.length, 2)
  assert.ok(await readGalleryPage(old, held.pages[2]!.next, 2, ask, budget), 'the next page on scrolling is no return')
})

test('a removed post that is not among the live ones leaves the same list', () => {
  const live = [{ post: post(23, ['new']), round: 1 }, { post: post(21, ['x']), round: 1 }]
  assert.equal(dropLive(live, 22), live)
  assert.deepEqual(dropLive(live, 23).map((one) => one.post.postId), [21])
})
