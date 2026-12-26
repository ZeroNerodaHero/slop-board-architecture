import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const sidebar = readFileSync(join(import.meta.dirname, '../src/app/board/ThreadSidebar.tsx'), 'utf8')
const sheet = sidebar.slice(sidebar.indexOf('export function ThreadListSheet'))

test('the phone thread sheet centers the open thread once, not on every list change', () => {
  assert.match(sheet, /const centered = useRef<string \| null>\(null\)/)
  assert.match(sheet, /centered\.current === currentSlug\) return/)
  assert.match(sheet, /if \(!loading\) centered\.current = currentSlug/)
  assert.match(sheet, /\}, \[currentSlug, list\.cards\.length, loading\]\)/)
})
