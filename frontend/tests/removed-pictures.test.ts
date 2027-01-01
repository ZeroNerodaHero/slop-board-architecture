import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { isRemoved, learnRemoved, takeRemoved } = await import('../src/infra/removed-pictures.ts')
const { RemovedTile } = await import('../src/shared-components/RemovedTile.tsx')
const { LeadThumb } = await import('../src/app/board/lead-thumb.tsx')
const { PreviewPicture } = await import('../src/shared-components/PreviewPicture.tsx')

const learn = (data: unknown) => learnRemoved(JSON.stringify(data), data)
const pic = (id: string) => `/api/chat-images/${id}`
const lead = (src: string) => renderToStaticMarkup(createElement(LeadThumb, { src, side: 320 }))

test('a picture, a poster and a card picture are known by the mark in the answer', () => {
  learn({
    thread: {
      posts: [
        { id: 1, images: [{ id: 'a1', src: pic('a1'), removed: true }, { id: 'a2', src: pic('a2') }] },
        { id: 2, images: [], file: { kind: 'video', src: '/api/chat-videos/v1', poster: pic('p1'), removed: true } }
      ]
    }
  })
  learn([{ slug: 'one', thumb: pic('t1'), thumbRemoved: true }, { slug: 'two', thumb: pic('t2') }])
  for (const src of [pic('a1'), '/api/chat-videos/v1', pic('p1'), pic('t1')]) assert.equal(isRemoved(src), true, src)
  for (const src of [pic('a2'), pic('t2')]) assert.equal(isRemoved(src), false, src)
})

test('every size and the show address of a removed picture are removed', () => {
  learn({ id: 'b1', src: pic('b1'), removed: true })
  for (const end of ['', '?thumb=160', '?show=1']) assert.equal(isRemoved(pic('b1') + end), true, end)
})

test('an answer without the mark, a false mark and words that look like it change nothing', () => {
  learn({ id: 'c1', src: pic('c1') })
  learn({ id: 'c2', src: pic('c2'), removed: false })
  learn({ text: '"removed":true', images: [{ id: 'c3', src: pic('c3') }] })
  learn({ thumb: pic('c4'), thumbRemoved: null })
  for (const id of ['c1', 'c2', 'c3', 'c4']) assert.equal(isRemoved(pic(id)), false, id)
  for (const none of [null, undefined, '']) assert.equal(isRemoved(none), false)
})

test('an address that is not a board file is never taken as removed', () => {
  takeRemoved(['https://example.com/a.png', '/icon-512.png', 7, null, undefined])
  assert.equal(isRemoved('https://example.com/a.png'), false)
  assert.equal(isRemoved('/icon-512.png'), false)
})

test('a card picture becomes the tile, every other one stays a picture', () => {
  const before = lead(pic('d1'))
  assert.match(before, /chat-images\/d1/)
  assert.doesNotMatch(before, /data-removed-tile/)
  takeRemoved([pic('d1')])
  const after = lead(pic('d1'))
  assert.match(after, /data-removed-tile/)
  assert.doesNotMatch(after, /chat-images\/d1/)
  assert.match(lead(pic('d2')), /chat-images\/d2/)
})

test('a hover picture becomes the tile, every other one stays a picture', () => {
  const draw = (src: string) => renderToStaticMarkup(createElement(PreviewPicture, { src } as Parameters<typeof PreviewPicture>[0]))
  assert.doesNotMatch(draw(pic('e1')), /data-removed-tile/)
  takeRemoved([pic('e1')])
  assert.match(draw(pic('e1')), /data-removed-tile/)
  assert.doesNotMatch(draw(pic('e2')), /data-removed-tile/)
})

test('the tile says its word and never names the picture', () => {
  const tile = renderToStaticMarkup(createElement(RemovedTile, {}))
  assert.match(tile, /aria-label="removed"/)
  assert.match(tile, /removed-face\.webp/)
  assert.match(renderToStaticMarkup(createElement(RemovedTile, { word: 'taken down', red: true })), /taken down/)
})
