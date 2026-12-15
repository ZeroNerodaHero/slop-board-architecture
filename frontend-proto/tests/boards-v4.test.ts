import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const home = read('app/home/HomePage.tsx')
const feed = read('app/home/boards-feed.tsx')
const board = read('app/board/BoardPage.tsx')
const thread = read('app/board/ThreadPage.tsx')
const compose = read('app/board/compose.tsx')
const prefs = read('app/board/prefs.tsx')
const clock = read('app/board/clock.ts')

test('new posts replaces live posts across home', () => {
  assert.doesNotMatch(home, /live posts/i)
  assert.doesNotMatch(feed, /live posts/i)
  assert.match(home, /title="new posts"/)
  assert.match(home, /heading="new posts"/)
  assert.match(feed, /new posts/)
})

test('board page is an image-first catalog with drop/new tile first and no inline board chips or hide-word form', () => {
  assert.doesNotMatch(board, /FiltersBar|BOARDS\.map|hide word/i)
  assert.match(board, /aside=\{<BoardMenu \/>\}/)
  assert.match(board, /id="board-new-thread"/)
  assert.ok(board.indexOf('id="board-new-thread"') < board.indexOf('active.map'), 'new thread tile sits first in the catalog grid')
  assert.match(board, /useFileDrop/)
  assert.match(board, /aspect-\[4\/3\]/)
})

test('hide words lives in an overflow menu opening a ConfirmDialog', () => {
  assert.match(prefs, /MenuButton/)
  assert.match(prefs, /ConfirmDialog/)
  assert.match(prefs, /label: 'hide words'/)
  assert.doesNotMatch(prefs, /BOARDS\.map/)
})

test('tripcode has one opt-in field with no checkbox duplication', () => {
  assert.doesNotMatch(compose, /Checkbox|type="checkbox"/)
  assert.match(compose, /id=\{`\$\{idPrefix\}-trip-toggle`\}/)
  assert.match(compose, /id=\{`\$\{idPrefix\}-trip`\}/)
})

test('opening post requires an image while replies do not', () => {
  assert.match(compose, /id="thread-submit"[^>]*disabled=\{!image\}/)
  assert.match(compose, /const canSend = text\.trim\(\)\.length > 0 \|\| image !== null/)
  assert.match(compose, /id="reply-submit"[^>]*disabled=\{!canSend\}/)
})

test('thread images reserve aspect ratio and expand inline', () => {
  assert.match(compose, /aspectRatio: `\$\{w\} \/ \$\{h\}`/)
  assert.match(compose, /aria-label=\{expanded \? 'collapse image' : 'expand image'\}/)
  assert.match(thread, /<PostImageView/)
})

test('board files follow repo rules', () => {
  for (const [name, src] of [
    ['board', board],
    ['thread', thread],
    ['compose', compose],
    ['prefs', prefs],
    ['clock', clock]
  ]) {
    assert.doesNotMatch(src, /shadow-|box-shadow|ring-|<select|<[a-z][^>]*\btitle=|\/\/ |\/\*[\s\S]*?\*\//, name)
    assert.doesNotMatch(src, /rounded-(sm|md|lg|xl|2xl|full)\b|rounded-\[(?!inherit\])/, name)
  }
})
