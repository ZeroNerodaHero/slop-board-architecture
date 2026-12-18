import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

await import('./alias.ts')

const { parseInline, parseLine, plainSnippet, quoteIds, renderInline, safeHref } = await import('../src/app/board/post-format.ts')

const ORIGIN = 'https://nodentity.xyz'
const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

type Part = ReturnType<typeof parseInline>[number]
type LinkPart = Extract<Part, { kind: 'link' }>

function walk(parts: Part[]): LinkPart[] {
  return parts.flatMap((part) => (part.kind === 'link' ? [part] : 'children' in part ? walk(part.children) : []))
}

function links(text: string) {
  return walk(parseInline(text, ORIGIN))
}

function hostOf(text: string) {
  const found = links(text)
  assert.equal(found.length, 1, `${JSON.stringify(text)} has one link`)
  return found[0]?.host
}

const html = (text: string) =>
  renderToStaticMarkup(
    createElement(
      'div',
      null,
      ...renderInline(parseInline(text, ORIGIN), {
        link: (href, label, key) => createElement('a', { key, href }, label),
        quote: (id, key) => createElement('button', { key }, `>>${id}`)
      })
    )
  )

function refused(dest: string) {
  assert.equal(safeHref(dest, ORIGIN), null, dest)
  const text = `[x](${dest})`
  assert.equal(links(text).length, 0, text)
  assert.doesNotMatch(html(text), /<a |href=|<img|<script/, text)
}

test('change 1: a link shows its host unless it stands alone', () => {
  assert.equal(hostOf('paypal.com/[login](https://evil.com)'), 'evil.com')
  for (const gap of ['\u200b', '\ufeff', '\u200a', '\u00a0']) assert.equal(hostOf(`[paypal](https://evil.com)${gap}.com`), 'evil.com', JSON.stringify(gap))
  assert.equal(hostOf('[x](https://evil.com)=1'), 'evil.com')
  assert.equal(hostOf('@[x](https://evil.com)'), 'evil.com')
  assert.equal(hostOf('\u202e[x](https://a.example)'), 'a.example')
  assert.equal(hostOf('![alt](https://a.example/a.png)'), 'a.example')
  assert.doesNotMatch(html('![alt](https://a.example/a.png)'), /<img/)
})

test('change 1 pins: sentence punctuation then a gap or the end still shows no host', () => {
  for (const text of [
    'see [here](https://a.example).',
    'see [here](https://a.example). next',
    '[here](https://a.example), and',
    'is it [here](https://a.example)?',
    '([here](https://a.example))',
    '"[here](https://a.example)"',
    'wow [here](https://a.example)!!',
    'see [here](https://a.example)...',
    '**[x](https://a.example)**',
    '>[x](https://a.example)',
    '\u201c[here](https://a.example)\u201d',
    'see\t[here](https://a.example)\tnow'
  ])
    assert.equal(hostOf(text), null, text)
  for (const text of [
    'pay[pal](https://evil.com)',
    '7[a](https://evil.com)',
    'paypal.[com](https://evil.com)',
    '[pay](https://evil.com)pal',
    '[a](https://evil.com)7',
    '[paypal](https://evil.com).com',
    "[paypal](https://evil.com)'s",
    '[paypal](https://evil.com)...com'
  ])
    assert.equal(hostOf(text), 'evil.com', text)
  for (const link of links('[paypal.](https://evil.com)[com](https://evil.com)')) assert.equal(link.host, 'evil.com')
})

test('change 2: more labels are not plain', () => {
  for (const mark of ['\u0660', '\u06f0', '\ua78f']) assert.equal(hostOf(`[paypal${mark}com](https://evil.com)`), 'evil.com', JSON.stringify(mark))
  assert.equal(hostOf('[paypal \u0323com](https://evil.com)'), 'evil.com')
  assert.equal(hostOf('[.](https://a.example)'), 'a.example')
  assert.equal(hostOf('[\u0323](https://a.example)'), 'a.example')
  assert.equal(hostOf('[>>12](https://a.example)'), 'a.example')
  assert.equal(hostOf('[\uff1e\uff1e\uff11\uff12](https://a.example)'), 'a.example')
  assert.deepEqual(quoteIds('>>1 [>>2](https://a.example) >>3'), [1, 3])
  for (const label of ['site', 'read the docs', 'part one, then two!', '(see here)', '日本語', 'привет мир', 'step 2']) assert.equal(hostOf(`[${label}](https://example.com)`), null, label)
})

test('change 3: the host is short and has a real top-level name', () => {
  for (const dest of ['http://nas.local/', 'http://router.lan/', 'http://pc.home/', 'http://db.internal/', 'http://box.localdomain/', 'http://router.home.arpa/', 'http://host.b1/', `https://www.paypal.com.${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.evil.example/`])
    refused(dest)
  for (const dest of ['https://a.example', 'https://example.co.uk', 'https://xn--pple-43d.com']) assert.ok(safeHref(dest, ORIGIN), dest)
})

test('change 4: this site refuses dot segments, backslashes and leftover encoding, and drops list', () => {
  const twice = (s: string) => s.replace(/%/g, '%25')
  const four = twice(twice(twice('/board/%2e%2e%2fapi%2fx')))
  for (const path of ['/board/%2e%2e%2fapi%2foauth%2fgithub%2fstart?link=1', '/board/..%2fapi/x', '/board/%5c..%5capi', '/board/%252e%252e%252fapi/x', four]) refused(`https://nodentity.xyz${path}`)
  assert.equal(safeHref('https://nodentity.xyz/board/tech?list=f#p5', ORIGIN), 'https://nodentity.xyz/board/tech#p5')
  assert.equal(new URL(safeHref('https://nodentity.xyz/board/tech?x=1&list=f', ORIGIN) ?? 'x:').search, '?x=1')
  assert.equal(safeHref('https://other.example/board/tech?list=f', ORIGIN), 'https://other.example/board/tech?list=f')
  assert.equal(safeHref('https://nodentity.xyz/board/tech', ORIGIN), 'https://nodentity.xyz/board/tech')
  const [link] = links('[x](https://nodentity.xyz/board/tech?list=f#p5)')
  assert.equal(link?.href, 'https://nodentity.xyz/board/tech#p5')
  assert.equal(link?.host, null)
  assert.match(read('app/board/post-format.ts'), /typeof location === 'undefined' \? '' : location\.origin/)
})

test('change 5: half-width kana marks do not open italics and curly quotes work like straight ones', () => {
  for (const text of ['(*\uff9f\u2200\uff9f*)', '(*\uff9f\u30fc\uff9f*)', '*\uff9f\u2732 wow \u2732\uff9f*'])
    assert.ok(parseLine(text, ORIGIN).parts.every((part) => part.kind === 'text'), text)
  const show = (text: string) =>
    parseInline(text, ORIGIN)
      .map((part) => (part.kind === 'text' ? part.text : 'children' in part ? `${part.kind}(${part.children.map((c) => ('text' in c ? c.text : '')).join('')})` : ''))
      .join('')
  assert.equal(show('\u201c*b*\u201d'), '\u201cem(b)\u201d')
  assert.equal(show('**\u201cb\u201d**'), 'strong(\u201cb\u201d)')
})

test('change 6: the preview trims the draft the way posting does', () => {
  assert.match(read('app/board/thread-preview.tsx'), /text\.trim\(\)\.split\('\\n'\)/)
})

test('plain known limits stay as they are', () => {
  assert.equal(plainSnippet('# >implying', 140), '>implying')
  assert.equal(plainSnippet('[>click](https://a.example) x', 140), '>click x')
})

test('hostile shapes stay cheap', () => {
  const shapes = ['a/[b](https://a.aa) ', '[a](https://a.aa).', '']
  for (const shape of shapes) {
    const text = shape ? shape.repeat(Math.ceil(20_000 / shape.length)) : '\u202e'.repeat(400) + '[a](https://a.aa) '.repeat(1100)
    let best = Infinity
    for (let k = 0; k < 3; k++) {
      const start = performance.now()
      parseInline(text, ORIGIN)
      best = Math.min(best, performance.now() - start)
    }
    assert.ok(best < 1500, `${JSON.stringify(shape.slice(0, 20))} took ${best} ms`)
  }
})
