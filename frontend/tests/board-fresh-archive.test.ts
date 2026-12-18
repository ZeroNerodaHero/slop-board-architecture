import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const data = readFileSync(join(import.meta.dirname, '../src/app/board/data.ts'), 'utf8')

test('a thread moving to the archive drops the kept archive list so the next visit loads it fresh', () => {
  const count = data.slice(data.indexOf('function count('), data.indexOf('function slotsOf('))
  assert.match(count, /if \(!by \|\| by\.archived > 0\) queryClient\.removeQueries\(\{ queryKey: boardKeys\.archive\(board\), type: 'inactive' \}\)/)
})
