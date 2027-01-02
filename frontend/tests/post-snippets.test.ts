import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { parseInline, parseLine, plainSnippet, quoteIdsOf } = await import('../src/app/board/post-format.ts')

const ORIGIN = 'https://nodentity.xyz'
const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const cut = (text: string, max: number) => plainSnippet(Array.from(text).slice(0, max).join(''), max)

test('a cut snippet keeps what the thread page would show as text', () => {
  assert.match(cut('c'.repeat(120) + ' I only run *nix at home and at work', 140), / I only run \*nix at ?$/)
  assert.match(cut('c'.repeat(125) + ' call *args and more', 140), / call \*args and$/)
  assert.match(cut('d'.repeat(110) + ' [this aside runs past the cut and never closes in the excerpt] ok', 140), / \[this aside runs past the cut$/)
  assert.match(cut('e'.repeat(121) + ' handlers[name](handleClick) runs first', 140), / handlers\[name\]\(han$/)
})

test('a cut snippet drops a mark the cut left unfinished at its end', () => {
  assert.match(cut('a'.repeat(132) + ' **bold** move', 140), /a bold$/)
  assert.match(cut('b'.repeat(90) + ' [wiki](https://en.wikipedia.org/wiki/Go_(game)_strategy_and_tactics) is deep', 140), /b \[wiki\]\(https:\/\/en\.wikipedia\.org\/wiki\/Go_\(game\)_st?r?a?t?$/)
  assert.match(cut('f'.repeat(120) + ' see [the label](https://exa', 140), /f see \[the label\]\(http?s?/)
  assert.match(cut('g'.repeat(130) + ' ok **done', 140), /ok \*\*done$/)
  assert.equal(plainSnippet('**a** and [b](https://a.example)', 140), 'a and [b](https://a.example)')
})

test('the word filter reads the text without marks', () => {
  for (const [path, pattern] of [
    ['app/board/board-search.ts', /allows\(filters, `\$\{card\.subject\} \$\{plainSnippet\(card\.excerpt, 140\)\}`\)/],
    ['app/home/feed-words.ts', /allows\(filters, `\$\{post\.subject\} \$\{plainSnippet\(post\.text, TEXT_MOST\)\}/]
  ] as const)
    assert.match(read(path), pattern, path)
})

test('old text with stars between quotes, a tab after # or a star after a backslash keeps its look', () => {
  const plain = (text: string) => parseLine(text, ORIGIN).parts.every((part) => part.kind === 'text' || part.kind === 'bare')
  for (const text of ['"*" matches anything, so "*.*" and "*" are the same', "use '*' for any and '*' for all", "(*'ω'*)", '*a\\*', '*nix mirror: https://example.com/pub/*'])
    assert.ok(plain(text), text)
  assert.equal(parseLine('#\tdefine X').kind, 'plain')
  assert.equal(parseLine('# define X').kind, 'header')
  const mirror = parseInline('*nix mirror: https://example.com/pub/*').find((part) => part.kind === 'bare')
  assert.equal(mirror && mirror.kind === 'bare' ? mirror.text : '', 'https://example.com/pub/*')
  assert.equal(parseInline('*see https://x.com*')[0]?.kind, 'em')
  assert.equal(parseInline('"*b*"')[1]?.kind, 'em')
})

test('the preview draws a green line with the same links as any other line', () => {
  const preview = read('app/board/thread-preview.tsx')
  assert.match(preview, /renderInline\(parsed\.parts, INERT\)/)
})

test('quote ids are kept per text and the replied-to words per reply', () => {
  const text = '>>1 and >>2'
  assert.deepEqual(quoteIdsOf(text), [1, 2])
  assert.equal(quoteIdsOf(text), quoteIdsOf(text))
  assert.match(read('app/board/quotes.tsx'), /new Set\(quoteIdsOf\(post\.text\)\)/)
  assert.match(read('app/board/compose.tsx'), /const replyWords = useMemo\(\(\) => \(reply \? plainPost\(reply\.text\) : ''\), \[reply\]\)/)
})

