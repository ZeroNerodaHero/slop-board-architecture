import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

const { setStage } = await import('./fake-page.ts')
await setStage([], '/')

const { createElement } = await import('react')
const { renderToString } = await import('react-dom/server')
const { appendPosts, countUnloaded, dropPost, keepHeld, unpostThread, withoutPosts } = await import('../src/app/board/patch.ts')
const { boardKeys, removedFrame, takePost } = await import('../src/app/board/data.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { threadCounts } = await import('../src/app/board/last-post.ts')
const { ThreadCounts } = await import('../src/app/board/thread-counts.tsx' as string)
const { agoLine, agoSpoken } = await import('../src/utils/since.ts')

type ThreadPages = NonNullable<Parameters<typeof appendPosts>[0]>
type Page = ThreadPages['pages'][number]
type Post = Page['thread']['posts'][number]
type Card = NonNullable<Parameters<typeof threadCounts>[1]>

afterEach(() => queryClient.clear())

const BOARD = { slug: 'tech', title: 'tech', hue: 142, slots: 150, threads: 2, posts: 10, images: 4, archived: 1 }
const MINUTE = 60e3

function post(id: number, images = 0): Post {
  return { id, text: `post ${id}`, at: id * 10, op: id === 1, images: Array.from({ length: images }, (_, i) => ({ id: `i${id}-${i}`, src: '/i' })), audio: null, file: null, reply: null }
}

function page(posts: Post[], replies: number, images: number, over: Partial<Page['thread']> = {}): Page {
  return { board: BOARD, thread: { subject: 's', archived: false, closed: false, posts, hasMoreAfter: false, replies, images, ...over } }
}

function pages(...list: Page[]): ThreadPages {
  return { pages: list, pageParams: list.map((_, i) => i) }
}

function shown(data: ThreadPages | undefined): [number, number, number | undefined] {
  const { replies, images, lastPostAt } = data!.pages.at(-1)!.thread
  return [replies, images, lastPostAt]
}

function card(over: Partial<Card> = {}): Card {
  return { slug: 'a', board: 'tech', subject: 'a', opNum: 1, createdAt: 10, bumpedAt: 10, replies: 5, images: 4, views: 0, sticky: false, sunk: false, excerpt: '', thumb: null, lastPostAt: 40, ...over } as Card
}

test('the thread numbers follow every post that comes and goes, once', () => {
  const start = pages(page([post(1, 2), post(2)], 1, 2))
  const more = appendPosts(start, [post(3, 3), post(3, 3)])
  assert.deepEqual(shown(more).slice(0, 2), [2, 5])
  assert.deepEqual(shown(appendPosts(more, [post(3, 3)])).slice(0, 2), [2, 5])
  const less = dropPost(more, 3)
  assert.deepEqual(shown(less).slice(0, 2), [1, 2])
  assert.equal(dropPost(less, 3), less)
})

test('a post removed from an earlier page lowers the number that is shown', () => {
  const data = pages(page([post(1), post(2, 1)], 3, 2, { hasMoreAfter: true }), page([post(3), post(4, 1)], 3, 2))
  assert.deepEqual(shown(dropPost(data, 2)).slice(0, 2), [2, 1])
})

test('an answer older than what the page knows is put right', () => {
  const old = page([post(1), post(2, 1)], 1, 1)
  const kept = keepHeld(old, [post(3, 2)], 0)
  assert.deepEqual([kept.thread.replies, kept.thread.images], [2, 3])
  const left = withoutPosts(old, new Set([2]))
  assert.deepEqual([left.thread.replies, left.thread.images], [0, 0])
  assert.equal(withoutPosts(old, new Set([9])), old)
})

test('a long thread counts posts below what is loaded', () => {
  const data = pages(page([post(1), post(2)], 300, 20, { hasMoreAfter: true, lastPostAt: 3000 }))
  const more = countUnloaded(data, post(301, 2))
  assert.deepEqual(shown(more), [301, 22, 3010])
  assert.equal(countUnloaded(more, post(301, 2)), more)
  const frame = { board: 'tech', slug: 'a', postId: 301, last: [{ no: 300, name: null, at: 3000, text: '', thumb: null }] }
  assert.deepEqual(shown(unpostThread(more, { frame, images: 2 })), [300, 20, 3000])
  const whole = pages(page([post(1), post(2)], 1, 0))
  assert.equal(unpostThread(whole, { frame, images: 2 }), whole)
  assert.equal(countUnloaded(whole, post(3)), whole)
})

test('a reply that came before the page is counted once, and not when the page has it', () => {
  const key = boardKeys.thread('tech', 'long')
  const stored = () => queryClient.getQueryData<ThreadPages>(key)
  const store = (replies: number, images: number, lastPostAt: number) => queryClient.setQueryData<ThreadPages>(key, pages(page([post(1), post(2)], replies, images, { hasMoreAfter: true, lastPostAt })))
  takePost('tech', 'long', post(301, 2))
  assert.equal(stored(), undefined)
  store(300, 20, 3000)
  takePost('tech', 'long', post(302))
  assert.deepEqual(shown(stored()), [302, 22, 3020])
  takePost('tech', 'long', post(301, 2))
  assert.deepEqual(shown(stored()), [302, 22, 3020])
  store(300, 20, 3000)
  takePost('tech', 'long', post(302))
  assert.deepEqual(shown(stored()), [302, 22, 3020])
  store(302, 22, 3020)
  takePost('tech', 'long', post(302))
  assert.deepEqual(shown(stored()), [302, 22, 3020])
  assert.deepEqual(stored()!.pages[0]!.thread.posts.map((item) => item.id), [1, 2])
  queryClient.setQueryData<ThreadPages>(key, pages(page([post(1), post(2)], 302, 22, { hasMoreAfter: true, lastPostAt: 3020 }), page([post(300), post(301, 2), post(302)], 302, 22)))
  takePost('tech', 'long', post(303, 1))
  assert.deepEqual(shown(stored()).slice(0, 2), [303, 23])
  store(302, 22, 3020)
  takePost('tech', 'long', post(304))
  assert.deepEqual(shown(stored()), [303, 22, 3040])
  removedFrame({ type: 'board_post_removed', board: 'tech', slug: 'long', postId: 304, images: 0, last: [{ no: 302, name: null, at: 3020, text: '', thumb: null }] })
  takePost('tech', 'long', post(302))
  assert.deepEqual(shown(stored()), [302, 22, 3020])
})

test('the header takes the thread, and the card while the thread is behind', () => {
  const thread = page([post(1), post(2, 1)], 1, 1).thread
  assert.equal(threadCounts(null, undefined, false), null)
  assert.deepEqual(threadCounts(null, card(), false), { replies: 5, images: 4, views: 0, at: 40 })
  assert.deepEqual(threadCounts(thread, undefined, false), { replies: 1, images: 1, at: 20 })
  assert.deepEqual(threadCounts(thread, card(), false), { replies: 5, images: 4, views: 0, at: 40 })
  assert.deepEqual(threadCounts(thread, card(), true), { replies: 1, images: 1, views: 0, at: 20 })
  assert.deepEqual(threadCounts(thread, card({ lastPostAt: 20 }), false), { replies: 1, images: 1, views: 0, at: 20 })
  assert.equal(threadCounts({ ...thread, hasMoreAfter: true }, undefined, true), null)
  assert.deepEqual(threadCounts({ ...thread, hasMoreAfter: true, lastPostAt: 90 }, undefined, true), { replies: 1, images: 1, at: 90 })
})

test('the views are the higher number of the thread and its card, and left out while unknown', () => {
  const thread = (views?: number) => page([post(1), post(2)], 1, 0, { views }).thread
  const views = (...known: Parameters<typeof threadCounts>) => threadCounts(...known)?.views
  for (const fresh of [false, true]) {
    assert.equal(views(null, card({ views: 40 }), fresh), 40)
    assert.equal(views(thread(41), card({ views: 40 }), fresh), 41)
    assert.equal(views(thread(39), card({ views: 40 }), fresh), 40)
    assert.equal(views(thread(41), undefined, fresh), 41)
    assert.equal(views(thread(), card({ views: 40 }), fresh), 40)
    assert.equal(views(thread(41), card({ views: undefined }), fresh), 41)
    for (const unknown of [threadCounts(thread(), undefined, fresh), threadCounts(thread(), card({ views: undefined }), fresh), threadCounts(null, card({ views: undefined }), fresh)]) assert.equal('views' in unknown!, false)
  }
})

test('the time reads short on screen and in full words out loud', () => {
  const now = Date.UTC(2026, 11, 26)
  const at = (mins: number) => new Date(now - mins * MINUTE).toISOString()
  assert.deepEqual([0, 20, 180, 7200].map((mins) => agoLine(at(mins), now)), ['just now', '20m ago', '3h ago', '5d ago'])
  assert.deepEqual([0, 1, 20, 60, 7200].map((mins) => agoSpoken(at(mins), now)), ['just now', '1 minute ago', '20 minutes ago', '1 hour ago', '5 days ago'])
})

test('the line is text with its own words for a screen reader, and empty while unknown', () => {
  const draw = (counts: ReturnType<typeof threadCounts>) => renderToString(createElement(ThreadCounts, { counts }))
  const text = (html: string) => html.replace(/<[^>]+>/g, '')
  const at = Date.now() - 20 * MINUTE - 5000
  const line = draw({ images: 29, replies: 1250, at })
  assert.equal(text(line), '29i / 1.2kr / 20m ago')
  assert.match(line, /aria-label="29 images, 1250 replies, last post 20 minutes ago"/)
  assert.doesNotMatch(line, /<svg|<button/)
  assert.equal(text(draw({ images: 0, replies: 0, at })), '0i / 0r / 20m ago')
  const seen = (views: number) => draw({ images: 1, replies: 5, views, at })
  assert.equal(text(seen(40)), '1i / 5r / 40v / 20m ago')
  assert.match(seen(40), /aria-label="1 image, 5 replies, 40 views, last post 20 minutes ago"/)
  assert.match(seen(1), /5 replies, 1 view, last post/)
  assert.equal(text(seen(1250)), '1i / 5r / 1.2kv / 20m ago')
  assert.equal(text(seen(0)), '1i / 5r / 0v / 20m ago')
  assert.equal(text(draw(null)), '')
})
