import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { quoteLines, RECENT_GAP, recentCols, tileRem } = await import('../src/app/home/recent-rows.ts')

test('five in a row, fewer only where five are too narrow to read', () => {
  assert.deepEqual([240, 280, 340, 420, 520].map(recentCols), [3, 4, 5, 5, 5])
  assert.equal(recentCols(0), 3)
  for (let width = 240; width < 600; width++) {
    const cols = recentCols(width)
    assert.ok((width - RECENT_GAP * (cols - 1)) / cols >= 62, `${width}`)
  }
})

test('a low window makes the tiles lower, so that two groups still fit, and never gives up a row', () => {
  const need = (tile: number, group: number) => 2 * tile + RECENT_GAP + 56 + 2 * group + 6 + 2
  assert.equal(tileRem(need(72, 56), 56, 16, 400), 4.5)
  assert.equal(tileRem(5000, 56, 16, 400), 4.5)
  assert.equal(tileRem(need(50, 56), 56, 16, 400) * 16, 50)
  assert.equal(tileRem(need(50, 44), 56, 16, 300) * 16, 50)
  assert.equal(tileRem(need(50, 56), 56, 20, 400), 2.5)
  assert.equal(tileRem(0, 56, 16, 400), 2.25)
})

test('the words of a tile end above its tag', () => {
  assert.deepEqual([4.5, 3.75, 3, 2.25].map(quoteLines), [3, 2, 1, 1])
})

test('recent stands between the boards and the groups, on the computer home only', () => {
  const read = (path: string) => readFileSync(new URL(`../src/app/home/${path}`, import.meta.url), 'utf8')
  assert.match(read('HomePage.tsx'), /<BoardCats \/>\s*<\/Part>\s*<Recent \/>\s*<div ref=\{box\}/)
  assert.doesNotMatch(read('PhoneHome.tsx'), /home\/recent/)
})
