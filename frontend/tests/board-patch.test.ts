import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

const {
  appendPosts,
  bumpCards,
  dropFeedPost,
  dropPost,
  framedSince,
  keepHeld,
  markThread,
  prependFeed,
  pruneCards,
  stateCards,
  unpostCards
} = await import('../src/app/board/patch.ts')

type ThreadPages = NonNullable<Parameters<typeof appendPosts>[0]>
type Page = ThreadPages['pages'][number]
type Post = Page['thread']['posts'][number]
type Card = NonNullable<Parameters<typeof bumpCards>[0]>[number]
type Feed = Parameters<typeof bumpCards>[1]

const BOARD = { slug: 'tech', title: 'tech', hue: 142, slots: 150, threads: 2, posts: 10, images: 4, archived: 1 }

function post(id: number, images = 0): Post {
  return {
    id,
    text: `post ${id}`,
    at: id,
    op: id === 1,
    images: Array.from({ length: images }, (_, i) => ({ id: `i${id}-${i}`, src: `/api/chat-images/i${id}-${i}` })),
    audio: null,
    file: null,
    reply: null
  }
}

function page(ids: number[], hasMoreAfter = false): Page {
  return { board: BOARD, thread: { subject: 's', archived: false, closed: false, posts: ids.map((id) => post(id)), hasMoreAfter, replies: ids.filter((id) => id !== 1).length, images: 0 } }
}

function pages(...list: Page[]): ThreadPages {
  return { pages: list, pageParams: list.map((_, i) => i) }
}

function ids(data: ThreadPages | undefined): number[] {
  return data?.pages.flatMap((item) => item.thread.posts.map((p) => p.id)) ?? []
}

function card(slug: string, over: Partial<Card> = {}): Card {
  return { slug, board: 'tech', subject: slug, opNum: 1, createdAt: 100, bumpedAt: 100, replies: 2, images: 1, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null, ...over }
}

function feed(over: Partial<Feed> = {}): Feed {
  return { postId: 50, board: 'tech', slug: 'a', subject: 'a', kind: 'reply', text: 'hello', images: [], reply: null, at: 500, closed: false, sunk: false, ...over }
}

test('a post frame appends to the open tail once, in id order', () => {
  const data = pages(page([1, 2]), page([3]))
  const once = appendPosts(data, [post(5), post(4)])
  assert.deepEqual(ids(once), [1, 2, 3, 4, 5])
  assert.equal(appendPosts(once, [post(5), post(3)]), once)
  assert.equal(appendPosts(undefined, [post(4)]), undefined)
})

test('a post frame waits while the loaded tail has more after it', () => {
  const data = pages(page([1, 2], true))
  assert.equal(appendPosts(data, [post(9)]), data)
})

test('a refetched tail keeps held posts newer than it', () => {
  const stale = page([1, 2])
  const kept = keepHeld(stale, [post(1), post(2), post(3), post(4), post(4)], 0)
  assert.deepEqual(kept.thread.posts.map((p) => p.id), [1, 2, 3, 4])
  assert.equal(keepHeld(stale, [post(2)], 0), stale)
  const more = page([1, 2], true)
  assert.equal(keepHeld(more, [post(3)], 0), more)
  assert.deepEqual(keepHeld(page([]), [post(7), post(8)], 7).thread.posts.map((p) => p.id), [8])
})

test('removed posts and thread state patch every page in place', () => {
  const data = pages(page([1, 2]), page([3]))
  assert.deepEqual(ids(dropPost(data, 2)), [1, 3])
  const marked = markThread(data, { archived: true, closed: true })
  assert.ok(marked?.pages.every((item) => item.thread.archived && item.thread.closed))
  assert.equal(markThread(undefined, { closed: true }), undefined)
})

test('the feed prepends new posts once and drops removed ones', () => {
  const start = { posts: [feed({ postId: 2 }), feed({ postId: 1 })] }
  const next = prependFeed(start, [feed({ postId: 3 }), feed({ postId: 2 })], 2)
  assert.deepEqual(next?.posts.map((p) => p.postId), [3, 2])
  assert.deepEqual(dropFeedPost(next, 3)?.posts.map((p) => p.postId), [2])
  assert.equal(prependFeed(undefined, [feed()], 2), undefined)
})

test('a reply bumps its card to the top of its sticky and sunk group', () => {
  const cards = [card('pin', { sticky: true, bumpedAt: 1 }), card('b', { bumpedAt: 300 }), card('a', { bumpedAt: 200 }), card('down', { sunk: true, bumpedAt: 900 })]
  const next = bumpCards(cards, feed({ images: [{ id: 'x', src: '/x' }] }))!
  assert.deepEqual(next.map((c) => c.slug), ['pin', 'a', 'b', 'down'])
  const bumped = next.find((c) => c.slug === 'a')!
  assert.equal(bumped.replies, 3)
  assert.equal(bumped.images, 2)
  assert.equal(bumped.bumpedAt, 500)
})

test('a reply to a sunk card keeps its place, and one that archives it removes it', () => {
  const cards = [card('a', { bumpedAt: 300 }), card('s', { sunk: true, bumpedAt: 100 })]
  const sunk = bumpCards(cards, feed({ slug: 's', sunk: true }))!
  assert.equal(sunk.find((c) => c.slug === 's')!.bumpedAt, 100)
  assert.deepEqual(sunk.map((c) => c.slug), ['a', 's'])
  assert.deepEqual(bumpCards(cards, feed({ closed: true }))!.map((c) => c.slug), ['s'])
  assert.equal(bumpCards(cards, feed({ slug: 'nope' })), cards)
})

test('a new thread frame inserts a card below stickies, once', () => {
  const cards = [card('pin', { sticky: true }), card('old', { bumpedAt: 100 })]
  const next = bumpCards(cards, feed({ slug: 'new', subject: 'new one', kind: 'thread', text: 'x'.repeat(200), images: [{ id: 'i', src: '/api/chat-images/i' }] }))!
  assert.deepEqual(next.map((c) => c.slug), ['pin', 'new', 'old'])
  const made = next[1]!
  assert.equal(made.excerpt.length, 140)
  assert.equal(made.thumb, '/api/chat-images/i')
  assert.equal(made.images, 1)
  assert.equal(made.replies, 0)
  assert.equal(made.opNum, 50)
  assert.equal(made.createdAt, 500)
  assert.equal(made.views, 0)
  assert.equal(bumpCards(next, feed({ slug: 'new', kind: 'thread' })), next)
  assert.equal(bumpCards(undefined, feed()), undefined)
})

test('thread state moves, pins or removes the card', () => {
  const cards = [card('a', { bumpedAt: 300 }), card('b', { bumpedAt: 200 })]
  const state = { board: 'tech', slug: 'b', archived: false, closed: false, sunk: false, sticky: true }
  assert.deepEqual(stateCards(cards, state)!.map((c) => c.slug), ['b', 'a'])
  assert.deepEqual(stateCards(cards, { ...state, archived: true })!.map((c) => c.slug), ['a'])
  assert.equal(stateCards(cards, { ...state, slug: 'nope' }), cards)
  const less = unpostCards(cards, 9, new Map([[9, { frame: { board: 'tech', slug: 'a', postId: 9 }, images: 1 }]]))!
  assert.equal(less[0]!.replies, 1)
  assert.equal(less[0]!.images, 0)
})

test('a new thread past the slots archives the oldest unpinned cards', () => {
  const cards = [card('pin', { sticky: true, bumpedAt: 1 }), card('new', { bumpedAt: 300 }), card('mid', { bumpedAt: 200 }), card('old', { bumpedAt: 100, replies: 4, images: 3 })]
  assert.deepEqual(pruneCards(cards, 3).map((item) => item.slug), ['pin', 'new', 'mid'])
  assert.deepEqual(pruneCards(cards, 2).map((item) => item.slug), ['pin', 'new'])
  const sunk = pruneCards([card('a', { bumpedAt: 300, sunk: true }), card('b', { bumpedAt: 100 })], 1)
  assert.deepEqual(sunk.map((item) => item.slug), ['b'])
  assert.equal(pruneCards(cards, 4), cards)
  const pinned = [card('p', { sticky: true }), card('q', { sticky: true })]
  assert.equal(pruneCards(pinned, 1), pinned)
})

test('a reopen refetch keeps only posts that came by frame after it started', () => {
  const held = [post(3), post(4), post(5)]
  const arrivals = new Map([
    [3, 1],
    [4, 2],
    [5, 3]
  ])
  assert.deepEqual(framedSince(held, arrivals, 2).map((p) => p.id), [4, 5])
  assert.deepEqual(framedSince(held, arrivals, 4), [])
  assert.deepEqual(framedSince([post(9)], arrivals, 0), [])
  const tail = keepHeld(page([1, 2]), framedSince(held, arrivals, 3), 0)
  assert.deepEqual(tail.thread.posts.map((p) => p.id), [1, 2, 5])
})
