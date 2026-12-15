import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const home = read('app/home/HomePage.tsx')
const feed = read('app/home/boards-feed.tsx')
const board = read('app/board/BoardPage.tsx')
const thread = read('app/board/ThreadPage.tsx')
const composer = read('app/board/BoardComposer.tsx')
const compose = read('app/board/compose.tsx')
const prefs = read('app/board/prefs.tsx')
const lightbox = read('app/board/BoardLightbox.tsx')
const image = read('app/board/image.ts')

test('new posts replaces live posts across the home feed', () => {
  assert.doesNotMatch(home, /live posts/)
  assert.doesNotMatch(feed, /live posts/)
  assert.match(home, /title="new posts"/)
  assert.match(home, /heading="new posts"/)
  assert.match(feed, /new posts/)
})

test('board page removes inline board chips and moves hidden words into overflow menu and ConfirmDialog', () => {
  assert.doesNotMatch(board, /FiltersBar/)
  assert.doesNotMatch(prefs, /BOARDS\.map/)
  assert.match(board, /aside=\{<BoardMenu \/>\}/)
  assert.match(prefs, /<MenuButton/)
  assert.match(prefs, /<ConfirmDialog id="board-hidden-words" title="hidden words"/)
})

test('tripcode uses one tucked field in a stacked popover with no checkbox', () => {
  assert.doesNotMatch(compose, /Checkbox/)
  assert.match(compose, /useStackedWindow\(pop, 'attach', shown\)/)
  assert.match(compose, /type="password"/)
  assert.match(compose, /placeholder="tripcode"/)
})

test('docked composer handles thread creation, replies, quotes, and image thumbnail chip', () => {
  assert.match(composer, /<footer[\s\S]*data-dock=""/)
  assert.match(composer, /id=\{`\$\{prefix\}-image-chip`\}/)
  assert.match(composer, /id=\{`\$\{prefix\}-image-replace`\}/)
  assert.match(composer, /id=\{`\$\{prefix\}-image-remove`\}/)
  assert.match(composer, /id="composer-quotes"/)
  assert.match(composer, /const canSend = isThread \? Boolean\(image\) : Boolean\(text\.trim\(\) \|\| image\)/)
  assert.match(composer, /pasteFiles\(/)
  assert.match(board, /<BoardComposer[\s\S]*mode="thread"/)
  assert.match(board, /useFileDrop\(/)
  assert.match(thread, /<BoardComposer[\s\S]*mode="reply"/)
  assert.match(thread, /data-quote-trigger=\{post\.id\}/)
  assert.match(thread, /boxStyle\(\{ size: \[post\.image\.w, post\.image\.h\], max: POST_IMAGE_MAX \}\)/)
  assert.match(thread, /<BoardLightbox/)
})

test('boards files obey repo rules: no comments, no shadows, no ring, no html title=, no native select', () => {
  for (const [name, src] of [
    ['BoardPage', board],
    ['ThreadPage', thread],
    ['BoardComposer', composer],
    ['compose', compose],
    ['prefs', prefs],
    ['BoardLightbox', lightbox],
    ['image', image]
  ]) {
    assert.doesNotMatch(src, /\/\/ |\/\*|\bshadow\b|shadow-|drop-shadow|ring-|<select|<[a-z][^>]*\btitle=/, name)
  }
  assert.doesNotMatch(lightbox, /<Tooltip[^>]*content=["']close["']/)
})
