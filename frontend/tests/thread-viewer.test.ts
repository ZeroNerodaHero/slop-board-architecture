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
  __BUILD__: 'b1',
  location: new URL('http://local/groups/tea'),
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing
})
globalThis.fetch = (async () => new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch

const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { PostAttachments } = await import('../src/app/board/attach-row.tsx')
const { postMedia } = await import('../src/app/board/post-media.ts')
const { mediaKey, stepIn } = await import('../src/infra/media-gallery.ts')
const { MediaView } = await import('../src/shared-components/MediaView.tsx')

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const post = (id: number, pictures: string[], over: object = {}) => ({
  id,
  text: '',
  at: 1000 + id,
  op: id === 1,
  images: pictures.map((name) => ({ id: name, src: `/${name}` })),
  audio: null,
  file: null,
  reply: null,
  ...over
})
const clip = { id: 'f1', kind: 'video', name: 'clip.mp4', size: 9, src: '/f1', videoId: 'v1', posterId: 'v1p' }
const opening = post(1, ['op'])
const single = post(2, ['mine'])
const several = post(3, ['a', 'b'], { file: clip, fileAt: 1 })
const viewer = (from: ReturnType<typeof post>, at = 0) => {
  const items = postMedia(from as never)
  return renderToStaticMarkup(createElement(MediaView, { items, at, onStep: items.length > 1 ? () => undefined : undefined, onClose: () => undefined }))
}
const labels = (from: ReturnType<typeof post>) => [...renderToStaticMarkup(createElement(PostAttachments, { post: from as never })).matchAll(/aria-label="(open [^"]+)"/g)].map((hit) => hit[1])

test('a one-picture comment opens with no counter and no arrows', () => {
  const html = viewer(single)
  assert.match(html, /chat-images\/mine/)
  assert.match(html, /id="chat-picture-close"/)
  assert.match(html, /id="chat-media-download"/)
  assert.doesNotMatch(html, /chat-picture-count|chat-picture-prev|chat-picture-next/)
  assert.doesNotMatch(html, /chat-images\/(op|a|b)"/)
})

test('a post with several pages through its own, in the order shown', () => {
  const items = postMedia(several as never)
  assert.deepEqual(items.map(mediaKey), ['p:a', 'v:v1', 'p:b'])
  assert.equal(stepIn(items, 'p:b', 1), 'p:a')
  assert.equal(stepIn(items, 'p:a', -1), 'p:b')
  assert.match(viewer(several, 2), /id="chat-picture-count"[^>]*>3 \/ 3</)
})

test('the opening post and each comment stay apart, even with the same picture', () => {
  assert.deepEqual(postMedia(opening as never).map(mediaKey), ['p:op'])
  const again = post(4, ['op'], { author: { name: 'bob', avatar: 7 } })
  assert.deepEqual(postMedia(again as never), [{ kind: 'picture', id: 'op', sender: { from: 'bob', avatar: 7, at: 1004 } }])
})

test('a picture label counts only its own post', () => {
  assert.deepEqual(labels(single), ['open image'])
  assert.deepEqual(labels(several), ['open image 1 of 3', 'open video 2 of 3', 'open image 3 of 3'])
})

test('the thread page opens the viewer from one post, never the whole thread', () => {
  const page = read('app/board/ThreadPage.tsx')
  assert.match(page, /<OpenMediaContext\.Provider key=\{post\.id\} value=\{openFrom\(post\)\}>/)
  assert.match(page, /const shots = viewed \? postMedia\(viewed\) : \[\]/)
  assert.match(page, /onStep=\{shots\.length > 1 \?/)
  assert.doesNotMatch(page, /posts\.flatMap/)
})
