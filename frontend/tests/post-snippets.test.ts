import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { parseInline, parseLine, plainSnippet, quoteIdsOf } = await import('../src/app/board/post-format.ts')
const { matchesQuery } = await import('../src/app/board/post-format.ts')

const ORIGIN = 'https://nodentity.xyz'
const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

function hostOf(text: string) {
  const link = parseInline(text, ORIGIN).find((part) => part.kind === 'link')
  assert.ok(link && link.kind === 'link', `${JSON.stringify(text)} is a link`)
  return link.host
}

const cut = (text: string, max: number) => plainSnippet(Array.from(text).slice(0, max).join(''), max)

test('a link followed by sentence punctuation and a space or the line end shows no host', () => {
  for (const text of [
    'see [here](https://a.example).',
    'see [here](https://a.example). next',
    '[here](https://a.example), and',
    'is it [here](https://a.example)?',
    '([here](https://a.example))',
    '"[here](https://a.example)"',
    'wow [here](https://a.example)!!',
    'see [here](https://a.example)...'
  ])
    assert.equal(hostOf(text), null, text)
})

test('a link glued to a word, a dot or another link shows the host', () => {
  for (const text of [
    'pay[pal](https://evil.com)',
    '7[a](https://evil.com)',
    'paypal.[com](https://evil.com)',
    '[pay](https://evil.com)pal',
    '[a](https://evil.com)7',
    '[paypal](https://evil.com).com',
    "[paypal](https://evil.com)'s",
    '[paypal](https://evil.com)...com',
    '[paypal.](https://evil.com)[com](https://evil.com)'
  ])
    assert.equal(hostOf(text), 'evil.com', text)
})

test('a cut snippet keeps what the thread page would show as text', () => {
  assert.match(cut('c'.repeat(120) + ' I only run *nix at home and at work', 140), / I only run \*nix at ?$/)
  assert.match(cut('c'.repeat(125) + ' call *args and more', 140), / call \*args and$/)
  assert.match(cut('d'.repeat(110) + ' [this aside runs past the cut and never closes in the excerpt] ok', 140), / \[this aside runs past the cut$/)
  assert.match(cut('e'.repeat(121) + ' handlers[name](handleClick) runs first', 140), / handlers\[name\]\(han$/)
})

test('a cut snippet drops a mark or link the cut left unfinished at its end', () => {
  assert.match(cut('a'.repeat(132) + ' **bold** move', 140), /a bold$/)
  assert.match(cut('b'.repeat(90) + ' [wiki](https://en.wikipedia.org/wiki/Go_(game)_strategy_and_tactics) is deep', 140), /b wiki$/)
  assert.match(cut('f'.repeat(120) + ' see [the label](https://exa', 140), /f see the label$/)
  assert.match(cut('g'.repeat(130) + ' ok **done', 140), /ok \*\*done$/)
  assert.equal(plainSnippet('**a** and [b](https://a.example)', 140), 'a and b')
})

test('board search and the word filter read the text without marks', () => {
  const threadMatches = (query: string, card: { subject: string; excerpt: string }) => matchesQuery(query, card.subject, card.excerpt)
  const card = { subject: 'rules', excerpt: 'read the **rules** first' }
  assert.ok(threadMatches('the rules', card))
  assert.ok(threadMatches('badword', { ...card, excerpt: '[bad](https://a.example)word' }))
  for (const [path, pattern] of [
    ['app/board/stage.tsx', /allows\(filters, `\$\{card\.subject\} \$\{plainSnippet\(card\.excerpt, 140\)\}`\)/],
    ['app/board/BoardPage.tsx', /allows\(filters, `\$\{card\.subject\} \$\{plainSnippet\(card\.excerpt, 140\)\}`\)/],
    ['app/home/boards-feed.tsx', /allows\(filters, `\$\{post\.subject\} \$\{plainSnippet\(post\.text, 280\)\}/]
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

test('the preview keeps a green line all green', () => {
  const preview = read('app/board/thread-preview.tsx')
  assert.match(preview, /renderInline\(parsed\.parts, parsed\.kind === 'green' \? GREEN : INERT\)/)
})

test('quote ids are kept per text and the replied-to words per reply', () => {
  const text = '>>1 and >>2'
  assert.deepEqual(quoteIdsOf(text), [1, 2])
  assert.equal(quoteIdsOf(text), quoteIdsOf(text))
  assert.match(read('app/board/quotes.tsx'), /new Set\(quoteIdsOf\(post\.text\)\)/)
  assert.match(read('app/board/compose.tsx'), /const replyWords = useMemo\(\(\) => \(reply \? plainPost\(reply\.text\) : ''\), \[reply\]\)/)
})

test('a long label of punctuation stays cheap', () => {
  const unit = '[a' + '⁗'.repeat(118) + 'a](https://a.example) '
  const text = unit.repeat(Math.ceil(20_000 / unit.length))
  let best = Infinity
  for (let k = 0; k < 3; k++) {
    const start = performance.now()
    parseInline(text, ORIGIN)
    best = Math.min(best, performance.now() - start)
  }
  assert.ok(best < 1500, `${best} ms`)
})
