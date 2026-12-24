import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { boardOfPage, boardTrailFor, phoneBackLabel } from '../src/infra/back-trail.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const at = (pathname: string, key: string) => ({ pathname, search: '', hash: '', state: null, key })
const none = () => undefined

test('a board remembers the page it was opened from', () => {
  assert.deepEqual(boardTrailFor(at('/', 'a'), at('/board/tech', 'b'), 'PUSH', none), { origin: '/', depth: 1 })
  assert.deepEqual(boardTrailFor(at('/board/tech/hi', 'a'), at('/board/tech', 'b'), 'PUSH', none), { origin: '/board/tech/hi', depth: 1 })
  assert.deepEqual(boardTrailFor(at('/board/tech/gone', 'a'), at('/board/tech', 'b'), 'REPLACE', () => ({ origin: '/', depth: 1 })), { origin: '/', depth: 1 })
  assert.equal(boardTrailFor(at('/', 'a'), at('/board/tech', 'b'), 'POP', none), null)
  assert.equal(boardTrailFor(null, at('/board/tech', 'b'), 'PUSH', none), null)
  assert.equal(boardTrailFor(at('/', 'a'), at('/board/tech/hi', 'b'), 'PUSH', none), null)
})

test('a board page is a board or its archive, never a thread or the list', () => {
  assert.equal(boardOfPage('/board/tech'), 'tech')
  assert.equal(boardOfPage('/board/tech/archive'), 'tech')
  assert.equal(boardOfPage('/board/tech/hi'), null)
  assert.equal(boardOfPage('/board'), null)
})

test('the phone back control names where it goes', () => {
  assert.equal(phoneBackLabel('/'), 'bulletin')
  assert.equal(phoneBackLabel('/?view=boards'), 'boards')
  assert.equal(phoneBackLabel('/?view=groups'), 'groups')
  assert.equal(phoneBackLabel('/board'), 'boards')
  assert.equal(phoneBackLabel('/board/tech?list=a'), '/tech/')
  assert.equal(phoneBackLabel('/board/tech/hi'), 'thread')
  assert.equal(phoneBackLabel('/profile/ann'), 'ann')
})

test('on a phone only the board bar has new thread', () => {
  const board = read('app/board/phone-board.tsx')
  assert.match(board, /\{!archive && \(\s+<Button\s+id="board-new-thread"\s+variant="primary"/)
  assert.doesNotMatch(read('app/board/phone-thread.tsx'), /new thread|NewThreadDialog/)
  const stage = read('app/board/stage.tsx')
  assert.equal(stage.match(/<NewThreadDialog/g)?.length, 1)
  assert.match(stage, /phoneBar=\{open \? <PhoneThreadBar [^>]*\/> : <PhoneBoardBar /)
})

test('a phone board has one header row: back and its name are one control', () => {
  const board = read('app/board/phone-board.tsx')
  const bar = board.slice(board.indexOf('export function PhoneBoardBar'), board.indexOf('function RowBones'))
  const link = bar.slice(bar.indexOf('<Link'), bar.indexOf('</Link>'))
  assert.match(bar, /relative flex h-14 /)
  assert.match(link, /id="phone-back"/)
  assert.match(link, /<h1 id="board-title" className="truncate /)
  assert.match(link, /threadCount\(board, archive\)/)
  assert.match(bar, /h-9 shrink-0 [^"]*after:-inset-y-\[5px\]/)
  assert.match(bar, /id="phone-board-rule"/)
  assert.equal(board.match(/<h1/g)?.length, 1)
})

test('an anonymous post on a phone never draws a face', () => {
  const thread = read('app/board/phone-thread.tsx')
  assert.match(thread, /if \(!author\) return <span [^>]*>anonymous<\/span>/)
})
