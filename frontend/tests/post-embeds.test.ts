import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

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
const node = { style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { toggle: nothing, add: nothing, remove: nothing }, setAttribute: nothing, removeAttribute: nothing, appendChild: nothing }
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null, documentElement: node, body: node, head: node, createElement: () => ({ ...node }), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }),
  location: new URL('https://nodentity.xyz/board/tech/one'),
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing
})
globalThis.fetch = (async () => new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch

const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { Provider } = await import('jotai')
const { MemoryRouter } = await import('react-router-dom')
const { store } = await import('../src/infra/store.ts')
const { setShowEmbeds: show } = await import('../src/infra/atoms/settings-atoms.ts')
const { postLinks } = await import('../src/app/board/post-format.ts')
const { PhonePost } = await import('../src/app/board/phone-thread.tsx')
const { ThreadPreview } = await import('../src/app/board/thread-preview.tsx')

const links = (text: string) => postLinks(text).map((link) => link.href)
const TUBE = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const VIMEO = 'https://vimeo.com/22439234'
const FILE = 'https://videos.example.com/clip.mp4'
const PAGE = 'https://news.example.com/story'
const draw = (what: unknown) => renderToStaticMarkup(createElement(Provider, { store }, createElement(MemoryRouter, null, what as never)))
const post = (text: string, pictures: string[] = [], over: object = {}) => ({ id: 7, text, at: 1000, op: true, images: pictures.map((id) => ({ id, src: `/${id}`, aspect: 1 })), audio: null, file: null, reply: null, ...over })
const phone = (of: ReturnType<typeof post>) =>
  draw(createElement(PhonePost, { post: of as never, mine: true, asked: false, lit: false, onReply: nothing, onAsk: async () => undefined, onJump: nothing, onQuote: nothing, known: new Map() }))
const preview = (text: string) => draw(createElement(ThreadPreview, { boardTitle: 'tech', subject: 'a subject', text, tiles: [], name: null, onPlay: nothing }))
const players = (html: string) => [...html.matchAll(/data-embed="(\w+)"/g)].map((hit) => hit[1])

test('the links of a post come in order, plain ones and ones behind words', () => {
  const text = `see [this one](${TUBE}) and ${VIMEO}.\n> ${PAGE}\n\n# *a [file](${FILE})*`
  assert.deepEqual(links(text), [TUBE, VIMEO, PAGE, FILE])
})

test('an address the post does not draw as a link is not one', () => {
  for (const text of ['', 'no link here', 'http://localhost/a.mp4', 'http://127.0.0.1/a.mp4', 'https://a:b@example.com/a.mp4', '[no](javascript:alert(1))', 'https://nodentity.xyz/api/a.mp4', 'xhttps://example.com/a.mp4'])
    assert.deepEqual(links(text), [], text)
})

test('a post reads pictures, then the text, then the players', () => {
  for (const pictures of [['one'], ['one', 'two']]) {
    const html = phone(post(`words first ${TUBE}`, pictures))
    const order = ['chat-images/one', 'words first', 'data-embed="youtube"'].map((part) => html.indexOf(part))
    assert.ok(order[0]! > 0 && order[0]! < order[1]! && order[1]! < order[2]!, `${pictures}: ${order}`)
  }
})

test('the first two videos of a post get a player, the same one once', () => {
  assert.deepEqual(players(phone(post(`${PAGE} ${TUBE} [again](${TUBE}) ${FILE} ${VIMEO}`))), ['youtube', 'file'])
  assert.deepEqual(players(phone(post(`only ${PAGE}`))), [])
  assert.deepEqual(players(phone(post(''))), [])
})

test('nothing of the other site is in the page before a press', () => {
  const html = phone(post(`${TUBE} ${FILE}`))
  assert.doesNotMatch(html, /<iframe|ytimg|youtube-nocookie/)
  assert.match(html, /<video [^>]*preload="none"/)
  assert.match(html, /aria-label="play the youtube video"/)
})

test('a post without words still draws, and a comment has players too', () => {
  assert.deepEqual(players(phone(post(TUBE, ['one'], { op: false }))), ['youtube'])
})

test('the preview of a new thread shows the players under the words', () => {
  const html = preview(`look ${TUBE}`)
  assert.deepEqual(players(html), ['youtube'])
  assert.ok(html.indexOf('look ') < html.indexOf('data-embed="youtube"'))
  assert.deepEqual(players(preview('')), [])
})

test('show embeds turned off takes the players away and leaves the words', () => {
  show(false)
  try {
    for (const html of [phone(post(`words ${TUBE}`)), preview(`words ${TUBE}`)]) {
      assert.deepEqual(players(html), [])
      assert.match(html, /words/)
    }
  } finally {
    show(true)
  }
})

test('both thread pages draw the players right after the text', () => {
  const read = (path: string) => readFileSync(new URL(`../src/app/board/${path}`, import.meta.url), 'utf8')
  for (const path of ['ThreadPage.tsx', 'phone-thread.tsx']) assert.match(read(path), /<PostText text=\{post\.text\}[^\n]*\n\s*<\/div>\n\s*\)\}\n\s*<PostEmbeds text=\{post\.text\} \/>/, path)
})
