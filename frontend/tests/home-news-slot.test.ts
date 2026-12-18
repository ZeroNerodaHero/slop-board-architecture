import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const { newsSlot } = await import('../src/app/home/news-slot.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

test('home news picks one slot for each state', () => {
  assert.equal(newsSlot({ loading: true, failed: false, count: 0 }), 'loading')
  assert.equal(newsSlot({ loading: false, failed: true, count: 0 }), 'failed')
  assert.equal(newsSlot({ loading: false, failed: false, count: 0 }), 'empty')
  assert.equal(newsSlot({ loading: false, failed: false, count: 2 }), 'list')
})

test('home news and groups show designed states, not raw errors', () => {
  const feed = read('app/home/boards-feed.tsx')
  assert.match(feed, /no news yet/)
  assert.match(feed, /news did not load/)
  const home = read('app/home/HomePage.tsx')
  assert.match(home, /groups did not load/)
  assert.match(home, /id="home-groups-failed"/)
  assert.doesNotMatch(home, /messageOf\(query\.error\)/)
})
