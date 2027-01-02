import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { opLines } = await import('../src/app/board/post-format.ts')
const { quoteLines, RECENT_GAP, recentCols, tileRem } = await import('../src/app/home/recent-rows.ts')

test('five in a row, fewer only where five are too narrow to read', () => {
  assert.deepEqual([240, 280, 340, 420, 520].map(recentCols), [3, 4, 5, 5, 5])
  assert.equal(recentCols(0), 3)
  for (let width = 240; width < 600; width++) {
    const cols = recentCols(width)
    assert.ok((width - RECENT_GAP * (cols - 1)) / cols >= 62, `${width}`)
  }
})

test('a low window makes the tiles lower, so that two groups still fit, and never gives up a row', () => {
  const need = (tile: number, group: number) => 2 * tile + RECENT_GAP + 56 + 2 * group + 6 + 2
  assert.equal(tileRem(need(72, 56), 56, 16, 400), 4.5)
  assert.equal(tileRem(5000, 56, 16, 400), 4.5)
  assert.equal(tileRem(need(50, 56), 56, 16, 400) * 16, 50)
  assert.equal(tileRem(need(50, 44), 56, 16, 300) * 16, 50)
  assert.equal(tileRem(need(50, 56), 56, 20, 400), 2.5)
  assert.equal(tileRem(0, 56, 16, 400), 2.25)
})

test('the words of a tile end above its tag', () => {
  assert.deepEqual([4.5, 3.75, 3, 2.25].map(quoteLines), [3, 2, 1, 1])
})

test('recent stands between the boards and the groups, on the computer home only', () => {
  const read = (path: string) => readFileSync(new URL(`../src/app/home/${path}`, import.meta.url), 'utf8')
  assert.match(read('HomePage.tsx'), /<BoardCats \/>\s*<\/Part>\s*<Recent \/>\s*<div ref=\{box\}/)
  assert.doesNotMatch(read('PhoneHome.tsx'), /home\/recent/)
})

test('the preview is one card for recent, favorites and new posts, with words that are already there', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const card = read('shared-components/ThreadPreviewCard.tsx')
  assert.match(card, /<Words lines=\{lines\}/)
  assert.doesNotMatch(card, /request|useQuery|fetch|InnerHTML/)
  for (const path of ['app/home/recent.tsx', 'app/home/boards-feed.tsx']) {
    assert.equal(read(path).match(/<ThreadPreviewCard\s/g)?.length, 1, path)
    assert.doesNotMatch(read(path), /OpText|opLines/, path)
  }
  for (const path of ['shared-components/ThreadPreviewCard.tsx', 'app/home/bulletin-terminal.tsx']) assert.match(read(path), /import \{ Head, [^}]*Words \} from '@\/app\/home\/bulletin-parts'/, path)
  assert.equal(read('infra/my-threads.ts').match(/KEPT_TEXT = 300/g)?.length, 1)
})

test('the card reads all of the words the browser keeps, and knows where they were cut', () => {
  const kept = `>a green line\n${'word '.repeat(60)}`.slice(0, 300)
  assert.equal(opLines(kept, 300)[0], '>a green line')
  assert.equal(opLines(kept, 300).join('\n').length, kept.trim().length)
  const whole = `${'word '.repeat(40)}and [this](https://a.example`
  assert.match(opLines(whole, 300)[0] ?? '', / and \[this\]$/)
  assert.match(opLines('[one](https://a.example/x_(y))\'s and [two](http://b.example).')[0] ?? '', /^\[one\]'s and \[two\]\.$/)
  assert.match(opLines('see [go](https://a.example/Go_(ga')[0] ?? '', /^see \[go\]$/)
  assert.equal(opLines('[one](www.example.com/x_(y))\'s and [two](WWW.b.example).')[0], "[one]'s and [two].")
  assert.equal(opLines('see [go](www.example.com/Go_(ga')[0], 'see [go]')
  assert.equal(opLines('see www.example.com/a now')[0], 'see now')
  assert.deepEqual(opLines('https://a.example/only-a-link', 300), [])
})
