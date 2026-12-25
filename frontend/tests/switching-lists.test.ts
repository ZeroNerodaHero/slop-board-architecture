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
  CSS: { supports: (name: string) => name === '-webkit-nbsp-mode' },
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
const { RowText } = await import('../src/shared-components/RowText.tsx')
const { classifiedThreads } = await import('../src/app/home/bulletin-service.ts')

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
const PEOPLE = [
  `😀 https://a.example/one?X-Amz-Signature=${'A1b2C3d4'.repeat(100)}`,
  `she said \u201clook\u201d https://a.example/one?token=${'f0e1d2c3'.repeat(100)}`,
  `😀 ${'ه'.repeat(120)}`,
  'да\n'.repeat(300),
  'วันนี้อากาศดีมากเราจึงไปเดินเล่นที่สวนสาธารณะกับเพื่อนแล้วก็กินข้าวด้วยกัน'.repeat(10)
]
const onHome = (text: string) => classifiedThreads([{ color: '#fff', cards: [{ ...card, opText: text } as never] }], [])[0]!

test('a search result that switches direction at every letter waits until it is near, every letter of it', () => {
  for (const unit of SWITCHING) {
    const text = fill(unit, 1_490)
    const html = result(text)
    assert.match(html, /<span class="block \[content-visibility:auto\][^>]*style="contain-intrinsic-size:100vw auto \d+lh"/, unit)
    assert.ok(words(html).endsWith(text), unit)
  }
})

for (const [place, show] of Object.entries(PREVIEWS)) {
  test(`${place} that switches direction at every letter is laid out only at its start, and may break anywhere`, () => {
    for (const unit of SWITCHING) {
      const html = show(fill(unit, 2_000))
      assert.match(html, /class="[^"]*\[line-break:anywhere\]/, unit)
      assert.ok(words(html).length < 900, `${unit}: ${words(html).length} letters`)
      assert.ok(words(html).replaceAll('\u200b', '').includes(fill(unit, 700)), unit)
    }
    for (const unit of ['ا', 'ᠠ']) assert.ok(run(show(fill(unit, 2_000))) <= 40, unit)
  })
}

test('the same places draw what people write as before, every letter of it', () => {
  for (const [place, show] of Object.entries({ 'a search result': result, ...PREVIEWS }))
    for (const text of REAL) {
      const html = show(text)
      assert.doesNotMatch(html, /unicode-bidi|line-break|content-visibility/, `${place}: ${text.slice(0, 30)}`)
      if (!text.includes('  ')) assert.ok(words(html).includes(text.trim()), `${place}: ${text.slice(0, 30)}`)
    }
})

test('pins and the lines in a member card pass their text through the bound', () => {
  assert.match(src('app/explore/ServerRoom.tsx'), /<BoundText text=\{pin\.text\} \/>/)
  assert.match(src('shared-components/GroupMod.tsx'), /<BoundText text=\{words\} \/>/)
})

test('a search result keeps a costly text people write in place behind the name', () => {
  for (const text of PEOPLE) {
    const html = result(text)
    assert.doesNotMatch(html, /unicode-bidi|line-break|content-visibility/, text.slice(0, 30))
    assert.ok(words(html).endsWith(`: ${text}`), text.slice(0, 30))
  }
  for (const unit of ['ا', 'ᠠ', '\u0e40']) assert.match(result(fill(unit, 1_490)), /content-visibility:auto/, unit)
})

test('a home card lays out only the start of a text that switches direction at every letter, in its own order', () => {
  for (const unit of SWITCHING) {
    const item = onHome(fill(unit, 2_000))
    assert.equal(item.breaks, '[line-break:anywhere]', unit)
    assert.ok(item.lines.join('').length < 900, `${unit}: ${item.lines.join('').length} letters`)
    assert.ok(item.lines.join('').replaceAll('\u200b', '').startsWith(fill(unit, 700)), unit)
  }
  for (const unit of ['ا', 'ᠠ', '\u0e40']) assert.ok(run(onHome(fill(unit, 2_000)).lines.join(' ')) <= 40, unit)
})

test('a home card keeps every letter people write, and its size', () => {
  for (const text of [...REAL, ...PEOPLE]) {
    const item = onHome(text)
    assert.equal(item.breaks, undefined, text.slice(0, 30))
    assert.equal(item.lines.join('\n'), text.replace(/ +/g, ' ').trim(), text.slice(0, 30))
  }
  const size = (text: string) => (({ rows, chars, size }) => ({ rows, chars, size }))(onHome(text))
  assert.deepEqual(size(fill('aא', 2_000)), size(fill('ab', 2_000)))
})

test('every look of the home page lets such a card break anywhere', () => {
  assert.match(src('app/home/phone-bulletin.tsx'), /<Text lines=\{lines\} breaks=\{item\.breaks\}/)
  for (const file of ['app/home/bulletin-classifieds.tsx', 'app/home/bulletin-terminal.tsx']) {
    assert.match(src(file), /<Words lines=\{body\.own\}[^>]* breaks=\{(?:item\.)?breaks\} \/>/, file)
    assert.match(src(file), /className=\{cn\(\w+, (?:item\.)?breaks\)\}/, file)
  }
})

test('in safari a row cut with dots draws right-to-left text in short pieces, every letter of it', () => {
  const row = (text: string) => draw(createElement(RowText, { text }))
  for (const text of [...REAL, ...PEOPLE]) {
    const html = row(text)
    assert.equal(words(html), text, text.slice(0, 30))
    assert.doesNotMatch(html, /line-break/, text.slice(0, 30))
  }
  for (const text of [REAL[2]!, REAL[4]!]) for (const piece of row(text).split(/<[^>]*>/)) assert.ok(piece.trim().split(/\s+/).length <= 5, piece)
  assert.equal(row('plain words, nothing else in here at all'), 'plain words, nothing else in here at all')
  assert.ok(run(row(fill('ا', 280))) <= 40)
  assert.equal(words(row(fill('aאا', 280))), fill('aאا', 280))
})

test('the new posts, the replies in a card and a thread without a subject on a phone are such rows', () => {
  assert.match(src('app/home/boards-feed.tsx'), /<RowText text=\{plainSnippet\(post\.text, 280\)\} \/>/)
  assert.match(src('app/home/boards-feed.tsx'), /\{quote && <span className="[^"]*\[unicode-bidi:isolate\]"><ClosedText[^\n]*\n\s*<span className=\{quote \? '\[unicode-bidi:isolate\]' : undefined\}>\s*<RowText/)
  assert.match(src('app/home/bulletin-replies.tsx'), /<RowText text=\{reply\.text\} \/>/)
  assert.match(src('app/home/phone-bulletin.tsx'), /<RowText text=\{head\} \/>/)
})

test('in safari a long unbroken stretch that mixes scripts, numbers or marks is drawn in short pieces, a list people write is not', async () => {
  const { markedPieces } = await import('../src/shared-components/direction-marks.ts')
  const pieces = (text: string) => [markedPieces(text)].flat()
  for (const unit of ['\u05b7\u0661', '\u06611', '\u0670\u10d0', 'a\u1712', '\u1a68\u1a08', '\u0c2b\u0c04', '\u0a69\u0a76', '\u20d3\u20d0\u2098', '\u0ba4a', '\u0627.', '\u0e96\u0ece'])
    for (const n of [400, 1_990]) {
      if (n === 400 && unit === '\u0627.') continue
      const text = fill(unit, n)
      assert.equal(pieces(text).join(''), text, unit)
      assert.ok(pieces(text).length >= n / 90, `${unit} ${n}: ${pieces(text).length}`)
    }
  const lists = ['tree=עץ,car=מכונית,milk=חלב,', 'tree=شجرة,car=سيارة,milk=حليب,', 'tree=درخت,car=ماشین,milk=شیر,', 'דנה+052-3456789,', 'дерево,машина,молоко,']
  for (const text of [...REAL, ...PEOPLE, ...lists.map((words) => fill(words, 1_990))]) assert.equal(markedPieces(text), text, text.slice(0, 30))
})

test('in safari letters that join stay joined where a long text is drawn in pieces', async () => {
  const { markedPieces } = await import('../src/shared-components/direction-marks.ts')
  const glued = (n: number, sign: string, words: string[]) => fill(words.join(sign) + sign, n)
  const arabic = ['السلام', 'عليكم', 'ورحمة', 'الله', 'وبركاته', 'مدرسة', 'كتاب', 'صديقي', 'بيت', 'شمس']
  const voweled = ['مُحَمَّدٌ', 'كِتَابٌ', 'مَدْرَسَةٌ', 'بَيْتٌ', 'شَمْسٌ']
  const texts = [
    glued(1_500, '', arabic),
    glued(230, '', voweled),
    glued(600, '', voweled),
    glued(600, '،', voweled),
    glued(1_400, '', ['می\u200cخواهم', 'کتاب\u200cها', 'نمی\u200cدانم']),
    glued(1_400, '', ['گرمی', 'خوبصورت', 'پاکستان', 'زندگی', 'ہے', 'لڑکے']),
    glued(1_400, '', ['کوردستان', 'ئەمە', 'زمانی', 'پێشمەرگە', 'خۆشەویستی']),
    glued(1_300, '', ['ܫܠܡܐ', 'ܟܬܒܐ', 'ܡܕܝܢܬܐ']),
    glued(700, '߸', ['ߒߞߏ', 'ߟߐ߫ߛߌ', 'ߓߊߡߊ']),
    glued(700, '᠂', ['ᠮᠣᠩᠭᠣᠯ', 'ᠪᠢᠴᠢᠭ']),
    glued(700, '⹁', ['𞤢𞤣𞤤𞤢𞤥', '𞤆𞤵𞤤𞤢𞤪'])
  ]
  const free = /[،߸᠂⹁\u200cءاأإآدذرزژڑوۆةەےܐܕܬ]\p{M}*$/u
  for (const text of texts) {
    const pieces = [markedPieces(text)].flat()
    assert.equal(pieces.join(''), text)
    assert.ok(pieces.length > 1, text.slice(0, 30))
    for (const piece of pieces.slice(0, -1)) {
      assert.match(piece, free)
      assert.ok(piece.length >= 32 && piece.length <= 66, `${piece.length}: ${piece}`)
    }
  }
  for (const unit of ['ه', 'ߒ', 'ᠮ', 'بَ']) {
    const pieces = [markedPieces(fill(unit, 1_990))].flat()
    assert.ok(pieces.length >= 30, `${unit}: ${pieces.length}`)
    assert.ok(Math.max(...pieces.map((piece) => piece.length)) <= 65, unit)
  }
})

test('every place that shows what people write draws it in those pieces', () => {
  for (const file of ['app/board/post-format.ts', 'app/board/quotes.tsx', 'app/board/thread-row.tsx', 'app/board/catalog.tsx', 'app/home/news-words.tsx', 'app/search/SearchResults.tsx', 'shared-components/RowText.tsx', 'shared-components/BoundText.tsx', 'shared-components/LinkedText.tsx', 'shared-components/ChatCode.tsx'])
    assert.match(src(file), /markedPieces\(/, file)
})
