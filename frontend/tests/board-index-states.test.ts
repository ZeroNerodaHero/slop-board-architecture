import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const index = readFileSync(join(import.meta.dirname, '../src/app/board/index-page.tsx'), 'utf8')

test('the board index shows row bones until the boards arrive', () => {
  assert.match(index, /!listed\.data \? \(\s*<RowBones \/>/)
  assert.match(index, /<Skeleton id="board-index-skeleton">/)
})

test('bone rows share the real row size so nothing jumps', () => {
  const rows = index.match(/cn\([^)]*ROW, COLS\)/g) ?? []
  assert.ok(rows.length >= 1)
  assert.match(index, /ROW,\s*COLS\s*\)/)
  assert.match(index, /const ROW = '[^']*md:h-\[84px\]/)
})

test('a site with no boards says so', () => {
  assert.match(index, /id="board-index-empty"[\s\S]{0,120}no boards yet/)
})

test('bone rows hold room for the counts so the chart column does not move', () => {
  assert.match(index, /<Bone className="hidden h-4 w-\[141px\] md:block" \/>/)
})

test('a hovered row is a square band in the color of its board', () => {
  const link = index.match(/'group outline-none[^\n]*\n[^\n]*/)?.[0] ?? ''
  assert.match(link, /hover:bg-\[color:var\(--board-row\)\]/)
  assert.doesNotMatch(link, /rounded-(control|card|panel)|border-l/)
  assert.match(index, /\.\.\.boardHue\(row\.board\.hue\)/)
})

test('the focus ring of a row is drawn inside the list and follows its corners', () => {
  assert.match(index, /focus-visible:-outline-offset-2/)
  assert.match(index, /\[li:last-child>&\]:rounded-b-\[calc\(var\(--r-panel\)-1px\)\]/)
  assert.match(index, /max-md:\[li:first-child>&\]:rounded-t-\[calc\(var\(--r-panel\)-1px\)\]/)
})

test('quiet words and empty circles stay visible on the tint', () => {
  assert.equal(index.match(/text-textTertiary group-hover:text-textSecondary/g)?.length, 2)
  assert.match(index, /bg-backgroundTertiary group-hover:bg-\[color-mix\(in_srgb,var\(--board-picture\)_50%,transparent\)\]/)
})
