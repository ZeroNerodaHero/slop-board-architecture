import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const { postedParts } = await import('../src/utils/since.ts')
const { lastPostAt } = await import('../src/app/board/last-post.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src/app/board', path), 'utf8')
const HOUR = 3600e3

test('a post in the last day reads as time since', () => {
  const now = new Date(2026, 11, 24, 14, 5).getTime()
  assert.deepEqual(postedParts(now + 5000, now), ['now'])
  assert.deepEqual(postedParts(now - 59e3, now), ['now'])
  assert.deepEqual(postedParts(now - 60e3, now), ['1m ago'])
  assert.deepEqual(postedParts(now - 59 * 60e3, now), ['59m ago'])
  assert.deepEqual(postedParts(now - HOUR, now), ['1h ago'])
  assert.deepEqual(postedParts(now - 24 * HOUR + 1, now), ['23h ago'])
})

test('an older post reads as its local date and 24-hour time', () => {
  const now = new Date(2026, 11, 24, 14, 5).getTime()
  assert.deepEqual(postedParts(new Date(2026, 11, 23, 14, 5).getTime(), now), ['12/23/26', '14:05'])
  assert.deepEqual(postedParts(new Date(2026, 0, 3, 0, 7).getTime(), now), ['1/3/26', '00:07'])
})

test('a card is as old as its newest post, bumped or not', () => {
  const card = { slug: 'a', board: 'tech', subject: 'a', opNum: 1, createdAt: 100, bumpedAt: 200, replies: 1, images: 1, views: 0, sticky: false, sunk: true, excerpt: '', thumb: null }
  const reply = { no: 2, name: null, at: 900, text: '', thumb: null }
  assert.equal(lastPostAt({ ...card, last: [reply], lastPostAt: 300 }), 900)
  assert.equal(lastPostAt({ ...card, last: [], lastPostAt: 300 }), 100)
  assert.equal(lastPostAt({ ...card, lastPostAt: 300 }), 300)
  assert.equal(lastPostAt(card), 200)
})

test('every thread card shows its last post beside its counts', () => {
  for (const path of ['catalog.tsx', 'thread-row.tsx', 'phone-board.tsx']) assert.match(read(path), /<LastPost card=\{card\}/)
})
