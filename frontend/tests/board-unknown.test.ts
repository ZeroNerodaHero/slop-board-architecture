import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const stage = readFileSync(join(import.meta.dirname, '../src/app/board/stage.tsx'), 'utf8')
const thread = readFileSync(join(import.meta.dirname, '../src/app/board/ThreadPage.tsx'), 'utf8')

test('a board that does not exist opens the board list, not home', () => {
  assert.match(stage, /if \(gone\) return <Navigate to="\/board" replace \/>/)
  assert.doesNotMatch(stage, /<Navigate to="\/" /)
})

test('a thread that does not exist opens its board', () => {
  assert.match(thread, /if \(missing\) return <Navigate to=\{`\/board\/\$\{board\}`\} replace \/>/)
})
