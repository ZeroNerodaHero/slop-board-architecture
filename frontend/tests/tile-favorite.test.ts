import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { headsFor } = await import('../src/infra/aim.ts')
const { end, NONE_TAKEN, slotsOf, take } = await import('../src/app/home/kept-places.ts')
const { heightUnder, leastHeight } = await import('../src/shared-components/preview-size.ts')

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const star = (slug: string, unread = 0) => ({ board: 'tech', hue: 1, slug, subject: slug, archived: false, excerpt: null, at: 1, unread })
const drawn = (slots: { place: string; thread: unknown }[]) => slots.map(({ place, thread }) => (thread ? place.slice(5) : '-')).join(' ')

test('a mouse on its way to the card keeps it, any other way does not', () => {
  const card = { left: 100, top: 100, right: 400, bottom: 300 }
  assert.equal(headsFor({ x: 110, y: 40 }, { x: 115, y: 60 }, card), true)
  assert.equal(headsFor({ x: 20, y: 200 }, { x: 40, y: 200 }, card), true)
  assert.equal(headsFor({ x: 20, y: 60 }, { x: 40, y: 60 }, card), false)
  assert.equal(headsFor({ x: 115, y: 60 }, { x: 110, y: 40 }, card), false)
  assert.equal(headsFor({ x: 200, y: 200 }, { x: 205, y: 205 }, card), true)
  assert.equal(headsFor({ x: 50, y: 50 }, { x: 50, y: 50 }, card), false)
})

test('a thread taken off keeps its place, then leaves it empty, and comes back to it', () => {
  const all = [star('a', 1), star('b', 12), star('c')]
  const off = take(NONE_TAKEN, slotsOf(all, NONE_TAKEN), 'tech/b')
  const without = all.filter(({ slug }) => slug !== 'b')
  assert.equal(drawn(slotsOf(without, off)), 'a b c')
  const gone = end(off, 'tech/b')
  assert.equal(drawn(slotsOf(without, gone)), 'a - c')
  const back = slotsOf([star('b'), ...without], off)
  assert.equal(drawn(back), 'a b c')
  assert.equal(back[1]?.thread?.unread, 12)
  assert.equal(drawn(slotsOf([star('new'), ...without], gone)), 'new a - c')
  assert.equal(drawn(slotsOf([star('a')], gone)), 'a -')
  const both = end(take(gone, slotsOf(without, gone), 'tech/a'), 'tech/a')
  assert.equal(drawn(slotsOf([star('c')], both)), '- - c')
  assert.equal(drawn(slotsOf([star('c')], NONE_TAKEN)), 'c')
  assert.equal(end(NONE_TAKEN, 'tech/a'), NONE_TAKEN)
})

test('the row has its own room in the card', () => {
  assert.equal(leastHeight(16, 45), 269)
  assert.equal(heightUnder(425, 680, 4, 16), 251)
  assert.equal(heightUnder(425, 680, 4, 16, 45), 672)
})

test('no tile carries a star, the card of recent and favorites carries the row', () => {
  assert.doesNotMatch(read('app/board/star-button.tsx'), /TileStar/)
  assert.match(read('app/home/recent.tsx'), /action=\{<FavoriteRow /)
  assert.doesNotMatch(read('app/home/boards-feed.tsx'), /action=/)
  const row = read('app/home/tile-favorite.tsx')
  for (const name of ['add to favorites', 'remove from favorites', 'undo']) assert.ok(row.includes(`name: '${name}'`), name)
})
