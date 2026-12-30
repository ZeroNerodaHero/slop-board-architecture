import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { boardOfPage, boardTrailFor, leadsToBoard, phoneBackLabel, phoneParent } from '../src/infra/back-trail.ts'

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
  assert.match(board, /\{!archive && \(\s+<NewThreadButton\s+disabled=\{!board\}/)
  assert.ok(board.indexOf('<NewThreadButton') < board.indexOf('<PhoneSearchButton'))
  assert.doesNotMatch(read('app/board/phone-thread.tsx'), /new thread|NewThreadDialog/)
  const stage = read('app/board/stage.tsx')
  assert.equal(stage.match(/<NewThreadDialog/g)?.length, 1)
  assert.match(stage, /phoneBar=\{open \? <PhoneThreadBar board=\{board\} place=\{place\}>\{late && pictures\}\{star\}\{!late && pictures\}<\/PhoneThreadBar> : <PhoneBoardBar /)
})

test('a phone board and its threads share one header row: back and the board name are one control', () => {
  const bar = read('shared-components/PhoneBar.tsx')
  const link = bar.slice(bar.indexOf('<Link'), bar.indexOf('</Link>'))
  assert.match(bar, /relative flex h-14 /)
  assert.equal(bar.match(/<Link/g)?.length, 1)
  assert.match(link, /id="phone-back"/)
  assert.match(link, /<Name id=\{titleId\} className=\{cn\('min-w-0 truncate /)
  assert.match(link, /\{tag && <span className=\{cn\('shrink-0 [^}]*\}>\{tag\}<\/span>\}/)
  assert.match(bar, /id="phone-board-rule"/)
  const board = read('app/board/phone-board.tsx')
  assert.match(board, /titleId="board-title"\s+tag=\{archive \? 'archive' : undefined\}/)
  assert.doesNotMatch(board, /threadCount|board\.(threads|archived)/)
  assert.match(bar, /mx-1 mb-\[5px\] size-9 [^"]*after:-inset-\[5px\]/)
  const thread = read('app/board/phone-thread.tsx')
  const head = thread.slice(thread.indexOf('export function PhoneThreadBar'), thread.indexOf('export function PhoneThreadHead'))
  assert.equal(head.match(/<PhoneBar\s/g)?.length, 1)
  assert.doesNotMatch(head, /Link/)
  assert.doesNotMatch(thread, /phone-thread-meta|shortCount|views/)
  assert.match(bar, /\{children\}\s+<\/div>\s+<\/>\s+\)\}\s+<PhoneYou \/>/)
})

test('a phone thread steps back only to its own board or archive', () => {
  assert.equal(leadsToBoard('/board/tech?list=a', 'tech'), true)
  assert.equal(leadsToBoard('/board/tech/archive', 'tech'), true)
  assert.equal(leadsToBoard('/board/ai', 'tech'), false)
  assert.equal(leadsToBoard('/', 'tech'), false)
  assert.equal(leadsToBoard('/profile/ann', 'tech'), false)
})

test('a board that takes the place of a thread keeps the page the thread came from', () => {
  assert.deepEqual(boardTrailFor(at('/board/tech/hi', 'a'), at('/board/tech', 'b'), 'REPLACE', () => ({ origin: '/', depth: 2 })), { origin: '/', depth: 2 })
})

test('a board that takes the place of a thread never goes back to that thread or to itself', () => {
  assert.equal(boardTrailFor(at('/board/tech/hi', 'a'), at('/board/tech', 'b'), 'REPLACE', none), null)
  assert.equal(boardTrailFor(at('/board/tech/hi', 'a'), at('/board/tech', 'b'), 'REPLACE', () => ({ origin: '/board/tech', depth: 1 })), null)
  assert.deepEqual(boardTrailFor(at('/board/tech', 'a'), at('/board/tech', 'b'), 'REPLACE', () => ({ origin: '/board/tech/archive', depth: 1 })), { origin: '/board/tech/archive', depth: 1 })
  for (const path of ['/board/tech/hi', '/board/tech/archive']) assert.deepEqual(phoneParent(path), { to: '/board/tech', label: '/tech/', replace: true })
})

test('an anonymous post on a phone never draws a face', () => {
  const thread = read('app/board/phone-thread.tsx')
  assert.match(thread, /if \(!author\) return <span [^>]*>anonymous<\/span>/)
})
