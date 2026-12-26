import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const thread = readFileSync(join(import.meta.dirname, '../src/app/board/ThreadPage.tsx'), 'utf8')

test('a link to a post past the first page loads on until the post is there', () => {
  assert.match(thread, /const want = \/\^p\\d\+\$\/\.test\(id\) \? Number\(id\.slice\(1\)\) : 0/)
  assert.match(thread, /if \(moreFailed\) return\n\s+if \(want <= \(found\.posts\.at\(-1\)\?\.id \?\? 0\)\) \{\s+sought\.current = key/)
  assert.match(thread, /loadOn\(\)\n\s+\}, \[board, slug, hash, shownPosts, more, moreFailed\]\)/)
})

test('the jump happens once per thread and link', () => {
  assert.match(thread, /const key = `\$\{board\}\/\$\{slug\}#\$\{id\}`/)
  assert.match(thread, /if \(!found \|\| sought\.current === key\) return\n\s+if \(!id\) \{\s+sought\.current = key/)
  assert.match(thread, /const \{ hash, key \} = useLocation\(\)/)
  assert.ok(thread.indexOf('const sought = useRef') > thread.indexOf('const loadOn = '))
})
