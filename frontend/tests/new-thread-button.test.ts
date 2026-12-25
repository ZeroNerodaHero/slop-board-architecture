import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path: string) => readFileSync(new URL(`../src/app/board/${path}`, import.meta.url), 'utf8')

test('the board + is one shared button named new thread that says drop file under a dragged file', () => {
  const button = read('new-thread-button.tsx')
  assert.match(button, /<Tooltip content=\{dropping \? 'drop file' : 'new thread'\} open=\{dropping\} hideOnPress>/)
  assert.match(button, /id="board-new-thread"\s+variant="primary"\s+size="sm"\s+aria-label="new thread"/)
  for (const page of ['BoardPage.tsx', 'phone-board.tsx']) {
    assert.equal(read(page).match(/<NewThreadButton/g)?.length, 1)
    assert.doesNotMatch(read(page), /board-new-thread/)
  }
})
