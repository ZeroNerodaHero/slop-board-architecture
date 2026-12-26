import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

const { FEED_GAP, FEED_HEAD, FEED_ROW, keepRest, mapRoom, PAGE_TOP, restOf, wholeRows } = await import('../src/app/home/boards-room.ts')
const { stillPosts } = await import('../src/app/home/feed-still.ts')

const post = (postId: number, text = '') => ({ postId, board: 'random', slug: 't', subject: '', kind: 'reply' as const, text, images: [], reply: null, at: postId, closed: false, sunk: false })
const run = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, at) => post(from - at))
const ids = (posts: { postId: number }[]) => posts.map((one) => one.postId)

test('the map leaves two and a half rows under it', () => {
  const page = 516
  const left = page - mapRoom(page) - PAGE_TOP - FEED_HEAD
  assert.equal(left, 2.5 * FEED_ROW + 2 * FEED_GAP)
})

test('empty rows are only drawn whole', () => {
  assert.equal(wholeRows(129, 10), 2)
  assert.equal(wholeRows(50, 0), 1)
  assert.equal(wholeRows(49, 0), 0)
  assert.equal(wholeRows(5, 10), 0)
})

test('posts that arrive while you read change no row, and the oldest one stays', () => {
  const held = run(72, 1)
  assert.deepEqual(ids(stillPosts(held, run(75, 4))), ids(held))
})

test('a deleted post leaves the held rows, a changed one is drawn as it is now', () => {
  const held = run(5, 1)
  const now = [post(6), post(5), post(4, 'new words'), post(2), post(1)]
  const still = stillPosts(held, now)
  assert.deepEqual(ids(still), [5, 4, 2, 1])
  assert.equal(still[1]?.text, 'new words')
  assert.deepEqual(stillPosts(held, []), [])
})

test('the wait for the boards has the height the map had on this screen', (t) => {
  const kept = new Map<string, string>()
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) } })
  t.after(() => (was ? Object.defineProperty(globalThis, 'localStorage', was) : Reflect.deleteProperty(globalThis, 'localStorage')))
  const upright = { width: 355, room: 444 }
  assert.deepEqual(restOf(upright), { height: 428, stands: true })
  assert.deepEqual(restOf({ width: 300, room: 345 }), { height: 345, stands: true })
  assert.deepEqual(restOf({ width: 548, room: 97 }), { height: 428, stands: false })
  keepRest(upright, { height: 440, stands: true })
  keepRest({ width: 548, room: 97 }, { height: 460, stands: false })
  assert.deepEqual(restOf(upright), { height: 440, stands: true })
  assert.deepEqual(restOf({ width: 548, room: 97 }), { height: 460, stands: false })
  for (const old of ['428', 'null', '{', '[["355x444",0,true]]']) {
    kept.set('home:boards-map', old)
    assert.deepEqual(restOf(upright), { height: 428, stands: true }, old)
  }
})
