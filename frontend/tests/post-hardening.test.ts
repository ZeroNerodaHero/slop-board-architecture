import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

await import('./alias.ts')

const { parseInline, parseLine, plainSnippet, renderInline, safeHref } = await import('../src/app/board/post-format.ts')

const ORIGIN = 'https://nodentity.xyz'
const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

type Part = ReturnType<typeof parseInline>[number]
type LinkPart = Extract<Part, { kind: 'bare' }>

function walk(parts: Part[]): LinkPart[] {
  return parts.flatMap((part) => (part.kind === 'bare' ? [part] : 'children' in part ? walk(part.children) : []))
}

function links(text: string) {
  return walk(parseInline(text, ORIGIN))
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
  assert.equal(plainSnippet('[>click](https://a.example) x', 140), '[>click](https://a.example) x')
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
