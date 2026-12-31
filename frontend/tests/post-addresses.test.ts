import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('/infra/emotes.ts')) return { format: 'module-typescript', source: readFileSync(fileURLToPath(url), 'utf8').replace('(subscribe, () => version)', '(subscribe, () => version, () => version)'), shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')
Object.assign(globalThis, { location: new URL('https://nodentity.xyz/board/tech') })

const { PostText } = await import('../src/app/board/quotes.tsx')
const { LinkedText } = await import('../src/shared-components/LinkedText.tsx')
const { ThreadPreview } = await import('../src/app/board/thread-preview.tsx')

const LONG = 'https://www.example.com/r/words/comments/1yy1ibt/some_long_title_of_a_page_that_never_ends_here/'
const posted = (text: string) => renderToStaticMarkup(createElement(PostText, { text, known: new Map(), onJump: () => undefined }))
const previewed = (text: string) => {
  const all = renderToStaticMarkup(createElement(ThreadPreview, { boardTitle: 'tech', subject: 'a', text, tiles: [], name: null, onPlay: () => undefined }))
  return all.slice(all.indexOf('flow-root'))
}
const words = (html: string) => html.replace(/<[^>]*>/g, '')
const linked = (html: string) => Array.from(html.matchAll(/<a [^>]*>(.*?)<\/a>/g), (found) => words(found[1] ?? ''))
const blue = (html: string) => Array.from(html.matchAll(/<span class="text-primaryBlue[^>]*>((?:[^<]|<\/?bdi[^>]*>)*)<\/span>/g), (found) => words(found[1] ?? ''))

const TEXTS: Record<string, string[]> = {
  [LONG]: [LONG],
  [`[${LONG}]${LONG})`]: [LONG, LONG],
  [`it is gone.\n\n>see ${LONG}\n# www.example.com`]: [LONG, 'www.example.com'],
  '**bold https://example.com/a** and *www.example.com/b*': ['https://example.com/a', 'www.example.com/b'],
  '[words](https://example.com/c) (https://example.com/d).': ['words', 'https://example.com/d'],
  'https://example.com%2eevil.com/a [https://example.com%2eevil.com/a](https://example.com%2eevil.com/a)': Array(2).fill('https://example.com%2eevil.com/a (example.com.evil.com)'),
  'https://\u0430pple.com': ['https://\u0430pple.com (xn--pple-43d.com)'],
  '>https://user:password@example.com https://127.0.0.1/ https://nodentity.xyz/api/x': [],
  [`https://example.com/${'a'.repeat(600)}`]: []
}

test('the preview is blue exactly where the post has a link', () => {
  for (const [text, want] of Object.entries(TEXTS)) {
    assert.deepEqual(linked(posted(text)), want, text)
    assert.deepEqual(blue(previewed(text)), want, text)
    assert.doesNotMatch(previewed(text), /<a /, text)
  }
})

test('a posted address opens like a written link and www opens as https', () => {
  const [plain, written] = ['https://example.com/a', '[https://example.com/a](https://example.com/a)'].map(posted)
  assert.equal(plain, written)
  assert.match(posted('www.example.com/a'), /<a data-site="www\.example\.com" class="[^"]*" href="https:\/\/www\.example\.com\/a" target="_blank" rel="noopener noreferrer nofollow ugc">www\.example\.com\/a<\/a>/)
})

test('a chat line writes the real host behind an address that opens another one', () => {
  const said = (text: string) => renderToStaticMarkup(createElement(LinkedText, { text }))
  for (const [text, want] of [
    ['https://example.com%2eevil.com/a', 'example.com.evil.com'],
    ['www.example.com%2eevil.com', 'example.com.evil.com'],
    ['https://example.com@evil.com/a', 'evil.com'],
    ['https://evil.com\\@example.com', 'evil.com'],
    ['https://%D0%B0pple.com', 'xn--pple-43d.com']
  ] as const)
    assert.deepEqual(linked(said(`see ${text} ok`)), [`${text} (${want})`], text)
  for (const text of ['https://Example.com', 'www.example.com/a', 'https://example.com:443/a', 'http://example.com:8080', 'http://127.0.0.1:8080/', 'http://localhost/a']) assert.deepEqual(linked(said(`see ${text} ok`)), [text], text)
  assert.deepEqual(linked(said('https://example.com%2fevil.com')), [])
})

test('a label and the host behind it are kept apart from each other and from the line', () => {
  const host = '<bdi dir="ltr" class="text-textTertiary"> (evil.com)</bdi>'
  const label = (words: string, style: string) => `<bdi dir="ltr"${style && ` class="before:content-[var(--open)] after:content-[var(--close)]" style="${style}"`}>${words}</bdi>`
  for (const [words, style] of [
    ['a.com', ''],
    ['a\u202eb', '--open:&#x27;&#x27;;--close:&#x27;\u202c&#x27;'],
    ['a\u2067b', '--open:&#x27;&#x27;;--close:&#x27;\u2069&#x27;'],
    ['\u2069\u202eb', '--open:&#x27;\u2066&#x27;;--close:&#x27;\u202c&#x27;']
  ] as const)
    for (const draw of [posted, previewed]) assert.ok(draw(`see [${words}](https://evil.com) ok`).includes(label(words, style) + host), JSON.stringify(words))
  assert.doesNotMatch(posted('[words](https://evil.com) https://example.com'), /<bdi/)
})

test('a chat line keeps a link with direction marks apart and closes only what its own words leave open', () => {
  const said = (text: string) => renderToStaticMarkup(createElement(LinkedText, { text }))
  assert.match(said('see https://example.com/\u202eab ok'), /^see <a [^>]*><bdi dir="ltr"><bdi dir="ltr" [^>]*>https:\/\/example\.com\/\u202eab<\/bdi><\/bdi><\/a> ok$/)
  assert.match(said('\u2067see https://example.com/\u2069ab ok'), /^<span [^>]*style="--close:&#x27;\u2069&#x27;">/)
  assert.match(said('see https://example.com%2eevil.com ok'), /^see <a [^>]*>https:\/\/example\.com%2eevil\.com<bdi dir="ltr" class="text-textTertiary"> \(example\.com\.evil\.com\)<\/bdi><\/a> ok$/)
})

test('hundreds of addresses in one text draw fast', () => {
  const text = 'www.a.co https://b.example/c '.repeat(400)
  let best = Infinity
  for (let k = 0; k < 3; k++) {
    const start = performance.now()
    assert.equal(linked(posted(text)).length, 800)
    best = Math.min(best, performance.now() - start)
  }
  assert.ok(best < 1500, `${best} ms`)
})
