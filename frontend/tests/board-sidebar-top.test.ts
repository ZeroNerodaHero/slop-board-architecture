import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const board = readFileSync(join(import.meta.dirname, '../src/app/board/BoardPage.tsx'), 'utf8')

test('opening a thread drops the catalog height and scroll so the sidebar top shows', () => {
  assert.match(board, /if \(open\) \{\s+prev\.current = \{ slug, open: true \}\s+if \(inner\.current\) inner\.current\.style\.minHeight = ''\s+if \(scroller\.current\) scroller\.current\.scrollTop = 0\s+return/)
})
