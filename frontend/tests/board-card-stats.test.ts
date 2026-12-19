import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const { shortCount } = await import('../src/utils/count.ts')

const sidebar = readFileSync(join(import.meta.dirname, '../src/app/board/ThreadSidebar.tsx'), 'utf8')
const stats = sidebar.slice(sidebar.indexOf('function CardStats'), sidebar.indexOf('function shortAgo'))

test('thread card counts read out with their names', () => {
  assert.match(stats, /role="img" aria-label=\{counted\(card\.replies, 'reply', 'replies'\)\}/)
  assert.match(stats, /role="img" aria-label=\{counted\(card\.images, 'image', 'images'\)\}/)
  assert.match(stats, /role="img" aria-label=\{counted\(card\.views, 'view', 'views'\)\}/)
  assert.match(stats, /role="img" aria-label=\{`last reply \$\{when\}`\}/)
})

test('thread card stats stay on one line inside the card', () => {
  assert.match(stats, /absolute right-1 top-1 flex max-w-\[calc\(100%-0\.5rem\)\][^"]*overflow-hidden whitespace-nowrap/)
  assert.match(stats, /<RiEyeLine aria-hidden size=\{10\} \/>\s*\{shortCount\(card\.views\)\}/)
  assert.match(stats, /drop < 1 && \(\s*<Tooltip content="images">/)
  assert.match(stats, /drop < 2 && \(\s*<Tooltip content="last reply">/)
  assert.match(stats, /el\.scrollWidth > el\.clientWidth\) shrink\(\)/)
  assert.doesNotMatch(stats, /views`|'1 view'|<span aria-hidden>·<\/span>/)
})

test('card counts never take more than 4 characters', () => {
  const cases: [number, string][] = [
    [0, '0'],
    [999, '999'],
    [1000, '1k'],
    [9999, '9.9k'],
    [12345, '12k'],
    [999499, '999k'],
    [999999, '999k'],
    [1234567, '1.2m'],
    [999999999, '999m']
  ]
  for (const [n, out] of cases) {
    assert.equal(shortCount(n), out)
    assert.ok(out.length <= 4)
  }
})
