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
const { coverAgain, coverOf, isCovered, learnCovered, learnKeptCovers, uncover, uncoveredSrc } = await import('../src/infra/covered-pictures.ts')
const { LeadThumb, RowThumb } = await import('../src/app/board/lead-thumb.tsx')
const { MediaBox } = await import('../src/shared-components/MediaBox.tsx')
const { PreviewPicture } = await import('../src/shared-components/PreviewPicture.tsx')
const { BoardPicture } = await import('../src/app/home/board-picture.tsx')
const { galleryItems, galleryPosts } = await import('../src/app/home/gallery-rows.ts')
const { postLead } = await import('../src/app/board/lead.ts')
const { starredOf } = await import('../src/infra/favorites.ts')

const COVER = 'data:image/webp;base64,AAAA'
const OTHER = 'data:image/webp;base64,BBBB'
const pic = (id: string) => `/api/chat-images/${id}`
const learn = (data: unknown) => learnCovered(data, JSON.stringify(data))
const draw = (type: unknown, props: object) => renderToStaticMarkup(createElement(type as Parameters<typeof createElement>[0], props))

test('pictures, videos and card pictures are covered by the mark in the answer', () => {
  learn({
    thread: {
      posts: [
        { images: [{ id: 'a1', src: pic('a1'), cover: COVER }, { id: 'a2', src: pic('a2') }] },
        { images: [], file: { kind: 'video', src: '/api/chat-videos/v1', poster: pic('p1'), cover: COVER } }
      ]
    }
  })
  learn([{ slug: 'one', thumb: pic('t1'), thumbCover: OTHER }, { slug: 'two', thumb: pic('t2') }])
  for (const src of [pic('a1'), '/api/chat-videos/v1', pic('p1')]) assert.equal(coverOf(src), COVER, src)
  assert.equal(coverOf(pic('t1')), OTHER)
  for (const src of [pic('a2'), pic('t2'), null, undefined, '']) assert.equal(isCovered(src), false, String(src))
  for (const end of ['?thumb=160', '?show=1']) assert.equal(isCovered(pic('a1') + end), true, end)
})

test('a press shows a video and its still together, and leaving covers them again', () => {
  learn({ kind: 'video', src: '/api/chat-videos/v2', poster: pic('p2'), cover: COVER })
  assert.equal(uncoveredSrc(pic('p2')), pic('p2'))
  uncover(pic('p2'))
  assert.equal(isCovered('/api/chat-videos/v2'), false)
  assert.equal(uncoveredSrc('/api/chat-videos/v2'), '/api/chat-videos/v2?show=1')
  assert.equal(uncoveredSrc(pic('p2')), `${pic('p2')}?show=1`)
  learn({ kind: 'video', src: '/api/chat-videos/v2', poster: pic('p2'), cover: COVER })
  assert.equal(isCovered(pic('p2')), false)
  coverAgain()
  assert.equal(isCovered(pic('p2')), true)
  assert.equal(uncoveredSrc(pic('p2')), pic('p2'))
})

test('a fresh answer without the cover lifts it, an old copy never does', () => {
  learn({ src: pic('c1'), cover: COVER })
  const old = { thumb: pic('c1') }
  learnKeptCovers([old, { thumb: pic('c2'), thumbCover: COVER }], `"thumbCover":"${COVER}"`)
  assert.equal(isCovered(pic('c1')), true)
  assert.equal(isCovered(pic('c2')), true)
  learn({ src: pic('c1'), removed: true })
  assert.equal(isCovered(pic('c1')), true)
  learn({ src: pic('c1') })
  assert.equal(isCovered(pic('c1')), false)
})

test('an old copy read after a fresh answer does not bring a lifted cover back', () => {
  const src = '/api/chat-videos/h1'
  learn({ thread: { posts: [{ images: [{ id: 'h1', src: pic('h1') }], file: { kind: 'video', src, poster: pic('h2') } }] } })
  const old = [{ thumb: pic('h1'), thumbCover: COVER }, { kind: 'video', src, poster: pic('h2'), cover: COVER }]
  learnKeptCovers(old, JSON.stringify(old))
  for (const one of [pic('h1'), pic('h2'), src]) assert.equal(isCovered(one), false, one)
  learn({ src: pic('h1'), cover: COVER })
  learnKeptCovers([{ thumb: pic('h1') }], JSON.stringify(old))
  assert.equal(isCovered(pic('h1')), true)
})

test('only board pictures and a data picture count', () => {
  learn({ src: 'https://example.com/a.png', cover: COVER })
  learn({ src: pic('d1'), cover: 'https://example.com/a.png' })
  learn({ src: pic('d2'), cover: '' })
  for (const src of ['https://example.com/a.png', pic('d1'), pic('d2')]) assert.equal(isCovered(src), false, src)
})

test('every leaf draws the cover and never names the picture', () => {
  learn([{ src: pic('e1'), cover: COVER }])
  const leaves: [string, unknown, object][] = [
    ['card', LeadThumb, { src: pic('e1'), side: 320 }],
    ['video card', LeadThumb, { src: pic('e1'), side: 320, video: true }],
    ['row', RowThumb, { src: pic('e1') }],
    ['post', MediaBox, { src: pic('e1'), box: [150, 150] }],
    ['hover', PreviewPicture, { src: pic('e1'), video: false, small: null, mark: 'md', onLost: () => undefined }],
    ['home', BoardPicture, { srcs: [pic('e1'), pic('e2')], near: true, mark: 'sm', still: true }]
  ]
  for (const [name, type, props] of leaves) {
    const html = draw(type, props)
    assert.match(html, /data-nsfw-cover/, name)
    assert.match(html, />nsfw</, name)
    assert.ok(html.includes(COVER), name)
    assert.doesNotMatch(html, /\/api\//, name)
    assert.doesNotMatch(html, /data-play-mark/, name)
  }
  assert.doesNotMatch(draw(LeadThumb, { src: pic('e2'), side: 320 }), /data-nsfw-cover/)
  uncover(pic('e1'))
  const shown = draw(RowThumb, { src: pic('e1') })
  assert.doesNotMatch(shown, /data-nsfw-cover/)
  assert.ok(shown.includes(`${pic('e1')}?show=1`))
  coverAgain()
})

const post = (postId: number, rest: object) => ({ postId, board: 'b', slug: 's', subject: '', kind: 'thread' as const, text: '', images: [], reply: null, at: 1, closed: false, sunk: false, ...rest })

test('the media tab leaves covered pictures and videos out', () => {
  const flagged = post(3, { images: [{ id: 'f1', src: pic('f1'), cover: COVER }] })
  const mixed = post(2, { images: [{ id: 'f2', src: pic('f2'), cover: COVER }, { id: 'f3', src: pic('f3') }] })
  const clip = post(1, { file: { kind: 'video', name: '', size: 1, src: '', poster: pic('f4'), cover: COVER } })
  const posts = galleryPosts([], [flagged, mixed, clip], [])
  assert.deepEqual(posts.map((one) => one.postId), [2])
  assert.deepEqual(galleryItems([flagged, mixed, clip], () => false).map((one) => one.src), [pic('f3')])
})

test('a card made on the page and a starred thread keep the cover', () => {
  assert.deepEqual(postLead(post(1, { images: [{ id: 'g1', src: pic('g1'), cover: COVER }] })), { thumb: pic('g1'), video: false, thumbCover: COVER })
  assert.deepEqual(postLead(post(1, { images: [{ id: 'g2', src: pic('g2') }] })), { thumb: pic('g2'), video: false })
  const opened = { board: 'b', hue: 1, slug: 's', subject: '', archived: false }
  assert.equal(starredOf({ ...opened, first: { text: '', thumb: pic('g1'), thumbCover: COVER, video: false, no: 1 } }).thumbCover, COVER)
  assert.equal('thumbCover' in starredOf({ ...opened, first: { text: '', thumb: pic('g2'), video: false, no: 1 } }), false)
})
