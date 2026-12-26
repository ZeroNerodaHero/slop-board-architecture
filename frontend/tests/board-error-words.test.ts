import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src/app/board', path), 'utf8')
const failure = read('failure.tsx')

test('server words win, and a wordless crash says the server hit an error', () => {
  assert.match(failure, /const BROKE = 'the server hit an error'/)
  assert.match(failure, /if \(said\) return err\.message\n\s+return err instanceof ApiError && err\.status >= 500 && err\.status !== 502 && err\.status !== 504 \? BROKE : OFFLINE/)
})

test('load failures offer try again, other notices keep ok', () => {
  assert.match(failure, /yes=\{retry \? 'try again' : 'ok'\}/)
  assert.match(read('index-page.tsx'), /id="boards-failed"\s+retry/)
  const stage = read('stage.tsx')
  assert.match(stage, /id="threads-failed"\s+retry/)
  assert.match(stage, /id="board-failed"\s+retry/)
  const thread = read('ThreadPage.tsx')
  assert.match(thread, /id="thread-failed" words=\{words\} retry/)
  assert.match(thread, /id="more-failed"\s+retry/)
  assert.doesNotMatch(read('board-drop.tsx'), /id="board-drop-refused"[^/]*retry/)
})

test('the new words fit the copy limit', () => {
  for (const words of ['the server hit an error', 'try again']) assert.ok(words.split(' ').length <= 8)
})
