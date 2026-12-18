import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const sidebar = readFileSync(join(import.meta.dirname, '../src/app/board/ThreadSidebar.tsx'), 'utf8')
const stats = sidebar.slice(sidebar.indexOf('function CardStats'), sidebar.indexOf('function shortAgo'))

test('thread card counts read out with their names', () => {
  assert.match(stats, /role="img" aria-label=\{`\$\{card\.replies\} replies`\}/)
  assert.match(stats, /role="img" aria-label=\{`\$\{card\.images\} images`\}/)
  assert.match(stats, /aria-label=\{`last reply \$\{when\}`\}/)
})
