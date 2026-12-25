import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ReactNode } from 'react'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(new EventTarget(), { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: nothing, remove: nothing, toggle: nothing }, style: { setProperty: nothing }, dataset: {} } })
})
globalThis.fetch = (async () => Response.json({ emotes: [] })) as typeof fetch

const react = createRequire(import.meta.url)('react') as typeof import('react')
const live = react.useSyncExternalStore
react.useSyncExternalStore = (listen, now, server) => live(listen, now, server ?? now)
const { createElement } = react
const { renderToString } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { SearchHit } = await import('../src/shared-components/ChatSearch.tsx')
const { OpText } = await import('../src/app/board/catalog.tsx')
const { ThreadRow } = await import('../src/app/board/thread-row.tsx')

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const draw = (node: ReactNode) => renderToString(createElement(MemoryRouter, null, node))
const card = { board: 'tech', slug: 'abc', subject: 'words', opNum: 1, opName: null, replies: 0, images: 0, views: 0, createdAt: 1, lastPostAt: 1, excerpt: '', thumb: null, last: [] }
const result = (text: string) => draw(createElement(SearchHit, { id: 1, at: 1, who: 'ann', text, images: 0, onClick: nothing }))
const PREVIEWS: Record<string, (text: string) => string> = {
  'a thread in the list': (text) => draw(createElement(ThreadRow, { card: { ...card, opText: text } as never, color: '#fff', onOpen: nothing })),
  'a thread in the list on a phone': (text) => draw(createElement(OpText, { text }))
}
const fill = (unit: string, n: number) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n)
const words = (html: string) => html.replace(/<!-- -->|<[^>]*>/g, '')
const run = (html: string) => Math.max(...html.replaceAll('<!-- -->', '').split(/<[^>]*>|[\s\u200b]/).map((part) => [...part].length))

const SWITCHING = ['aא', 'aאا', 'سa', 'א1', '\u202e\u2067aאا\u2066', '\u202ea', 'ס\u200e']
const REAL = [
  'שלום לכולם, מישהו מכיר מקום טוב לקפה ליד התחנה?',
  fill('שלום hello עולם 2024, ב-5:30 ביום 24.12.2024 😀 ', 1_490),
  fill('مرحبا hello بالعالم ٢٠٢٤، (١٢٣) رقمي 5678 ', 1_490),
  fill('השתמשנו ב-React ו-TypeScript עם ה-API של ה-Vercel בגרסה 5.2 ', 1_490),
  fill('سلام، من با React و TypeScript کار می‌کنم، نسخهٔ ۵٫۲ ', 1_490),
  '\u202a+972-50-123-4567\u202c \u200fשלום\u200f '.repeat(30),
  fill('漢字かな交じり文 hello ', 1_490),
  fill('नमस्ते दुनिया यह एक परीक्षण है ', 1_490),
  `${'final-office_flow%20'.repeat(24)}?token=${'f'.repeat(200)}`,
  fill('A1b2C3d4', 1_490)
]

test('a search result that switches direction at every letter waits until it is near and is drawn as typed', () => {
  for (const unit of SWITCHING) {
    const text = fill(unit, 1_490)
    const html = result(text)
    assert.match(html, /<span class="block \[content-visibility:auto\] \[unicode-bidi:isolate-override\][^>]*style="contain-intrinsic-size:100vw auto \d+lh"/, unit)
    assert.ok(words(html).endsWith(text.replace(/[\u200e\u202e\u2066\u2067]/g, '')), unit)
  }
})

for (const [place, show] of Object.entries(PREVIEWS)) {
  test(`${place} that switches direction at every letter is drawn as typed, its start only, with places to break`, () => {
    for (const unit of SWITCHING) {
      const html = show(fill(unit, 2_000))
      assert.match(html, /class="[^"]*\[unicode-bidi:isolate-override\]/, unit)
      assert.ok(run(html) <= 40, `${unit}: ${run(html)} letters without a place to break`)
      assert.ok(words(html).length < 900, `${unit}: ${words(html).length} letters`)
      assert.doesNotMatch(words(html), /[\u200e\u202e\u2066\u2067]/, unit)
    }
    for (const unit of ['ا', 'ᠠ']) assert.ok(run(show(fill(unit, 2_000))) <= 40, unit)
  })
}

test('the same places draw what people write as before, every letter of it', () => {
  for (const [place, show] of Object.entries({ 'a search result': result, ...PREVIEWS }))
    for (const text of REAL) {
      const html = show(text)
      assert.doesNotMatch(html, /isolate-override|content-visibility/, `${place}: ${text.slice(0, 30)}`)
      if (!text.includes('  ')) assert.ok(words(html).includes(text.trim()), `${place}: ${text.slice(0, 30)}`)
    }
})

test('pins and the lines in a member card pass their text through the bound', () => {
  assert.match(src('app/explore/ServerRoom.tsx'), /<BoundText text=\{pin\.text\} \/>/)
  assert.match(src('shared-components/GroupMod.tsx'), /<BoundText text=\{words\} \/>/)
})
