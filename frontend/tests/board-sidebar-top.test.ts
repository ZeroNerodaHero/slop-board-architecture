import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const board = readFileSync(join(import.meta.dirname, '../src/app/board/BoardPage.tsx'), 'utf8')

test('opening a thread drops the catalog height and scroll so the sidebar top shows', () => {
  assert.match(board, /if \(open\) \{\s+if \(body\) body\.style\.minHeight = ''\s+if \(box\) box\.scrollTop = 0\s+return/)
})

test('a catalog padded only so its first line can be at the top hides its scrollbar', () => {
  assert.match(board, /body\.style\.minHeight = ''\s+const short = body\.offsetHeight < need/)
  assert.match(board, /if \(!words\) restShort\.current = \{ place, short \}\s+if \(restShort\.current\?\.place === place \? restShort\.current\.short : short\) box\.dataset\.short = ''\s+else delete box\.dataset\.short/)
  assert.match(board, /data-\[short\]:\[scrollbar-width:none\] data-\[short\]:\[&::-webkit-scrollbar\]:hidden/)
})
