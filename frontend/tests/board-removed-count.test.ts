import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

globalThis.location = { origin: 'http://localhost', pathname: '/board/tech' } as Location

const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement } = await import('react')
const { renderToString } = await import('react-dom/server')
const { boardKeys, removedFrame, useThreads } = await import('../src/app/board/data.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

type Card = { slug: string; replies: number; images: number; bumpedAt: number; last?: { no: number }[] }

let asked = 0
globalThis.fetch = (async () => {
  asked += 1
  return new Response('{}')
}) as typeof fetch

function card(slug: string, over: object = {}) {
  return { slug, board: 'tech', subject: slug, opNum: 1, createdAt: 100, bumpedAt: 100, replies: 5, images: 4, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null, ...over }
}

function gone(postId: number, over: object = {}) {
  return { type: 'board_post_removed' as const, board: 'tech', slug: 'b', postId, ...over }
}

function start() {
  queryClient.clear()
  asked = 0
  queryClient.setQueryData(boardKeys.threads('tech'), [card('a', { bumpedAt: 300 }), card('b', { bumpedAt: 200, last: [{ no: 6 }, { no: 7 }, { no: 8 }] }), card('c')])
  queryClient.setQueryData(boardKeys.threads('art'), [card('b', { board: 'art' })])
}

function cards(board = 'tech'): Card[] {
  return queryClient.getQueryData<Card[]>(boardKeys.threads(board)) ?? []
}

test('a removed reply leaves the card of a thread that is not open, and nothing else changes', () => {
  start()
  const [a, b, c] = cards()
  const art = cards('art')
  assert.equal(removedFrame(gone(8, { images: 2 })), 8)
  assert.deepEqual(cards(), [a, { ...b, replies: 4, images: 2, last: [{ no: 6 }, { no: 7 }] }, c])
  assert.equal(cards()[0], a)
  assert.equal(cards('art'), art)
  assert.equal(asked, 0)
})

test('a removed frame heard twice lowers the count once', () => {
  start()
  removedFrame(gone(17, { images: 1 }))
  removedFrame(gone(17, { images: 1 }))
  assert.deepEqual([cards()[1]!.replies, cards()[1]!.images], [4, 3])
  removedFrame(gone(18, { images: 0 }))
  assert.deepEqual([cards()[1]!.replies, cards()[1]!.images], [3, 3])
})

test('a frame without a picture count takes it from the open thread or the feed', () => {
  start()
  const shot = { id: 'i', src: '/i' }
  queryClient.setQueryData(boardKeys.thread('tech', 'b'), { pages: [{ thread: { posts: [{ id: 27, images: [shot, shot] }] } }], pageParams: [0] })
  queryClient.setQueryData(boardKeys.feed, { posts: [{ postId: 28, images: [shot] }] })
  removedFrame(gone(27))
  assert.deepEqual([cards()[1]!.replies, cards()[1]!.images], [4, 2])
  removedFrame(gone(28))
  assert.deepEqual([cards()[1]!.replies, cards()[1]!.images], [3, 1])
  removedFrame(gone(29))
  assert.deepEqual([cards()[1]!.replies, cards()[1]!.images], [2, 1])
})

test('a removed frame for a card or board that is not listed changes nothing', () => {
  start()
  const before = cards()
  removedFrame(gone(37, { slug: 'nope' }))
  removedFrame({ ...gone(38), board: 'music' })
  assert.equal(cards(), before)
  assert.equal(queryClient.getQueryData(boardKeys.threads('music')), undefined)
})

test('the last replies on the card are refilled from the frame, keep newer ones and never bring a removed one back', () => {
  start()
  queryClient.setQueryData(boardKeys.threads('tech'), [card('b', { last: [{ no: 46 }, { no: 47 }, { no: 48 }] })])
  const nos = () => cards()[0]!.last!.map((item) => item.no)
  removedFrame(gone(47, { images: 0, last: [{ no: 45 }, { no: 46 }, { no: 48 }] }))
  assert.deepEqual(nos(), [45, 46, 48])
  removedFrame(gone(46, { images: 0, last: [{ no: 44 }, { no: 45 }] }))
  assert.deepEqual(nos(), [44, 45, 48])
  removedFrame(gone(45, { images: 0, last: [{ no: 44 }, { no: 47 }, { no: 48 }] }))
  assert.deepEqual(nos(), [44, 48])
  assert.equal(cards()[0]!.replies, 2)
  assert.equal(asked, 0)
})

test('an older list answer that lands after the removal does not bring the reply back', async () => {
  start()
  queryClient.removeQueries({ queryKey: boardKeys.threads('tech') })
  queryClient.setQueryData(boardKeys.boards, { boards: [{ slug: 'tech', title: 'tech', slots: 300 }], totals: {}, at: 1 })
  const held = globalThis.fetch
  let answer: (body: object) => void = () => {}
  globalThis.fetch = (() => new Promise((done) => (answer = (body) => done(new Response(JSON.stringify(body)))))) as typeof fetch
  const Probe = () => (useThreads('tech'), null)
  renderToString(createElement(QueryClientProvider, { client: queryClient }, createElement(Probe)))
  const query = queryClient.getQueryCache().find({ queryKey: boardKeys.threads('tech') })!
  const landed = query.fetch()
  await new Promise((done) => setTimeout(done, 5))
  removedFrame(gone(57, { images: 1, last: [{ no: 55 }, { no: 56 }, { no: 58 }] }))
  removedFrame(gone(58, { images: 2, last: [{ no: 54 }, { no: 55 }, { no: 56 }] }))
  answer({ threads: [card('a', { last: [{ no: 51 }] }), card('b', { last: [{ no: 56 }, { no: 57 }, { no: 58 }] })], next: null })
  await landed
  globalThis.fetch = held
  const [a, b] = cards()
  assert.deepEqual([a!.replies, a!.last!.map((item) => item.no)], [5, [51]])
  assert.deepEqual([b!.replies, b!.images, b!.last!.map((item) => item.no)], [3, 1, [54, 55, 56]])
})
