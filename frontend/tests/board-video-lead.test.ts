import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { postLead } = await import('../src/app/board/lead.ts')
const { bumpCards } = await import('../src/app/board/patch.ts')
const { classifiedThreads, gallery, isStill } = await import('../src/app/home/bulletin-service.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

type Feed = Parameters<typeof bumpCards>[1]

const video = { kind: 'video' as const, name: 'clip.mp4', size: 10, src: '/api/chat-videos/v', poster: '/api/chat-images/p' }
const image = { id: 'i', src: '/api/chat-images/i' }

test('a post leads with its first image or video, old posts with their first image', () => {
  assert.deepEqual(postLead({ images: [image], file: video }), { thumb: image.src, video: false })
  assert.deepEqual(postLead({ images: [image], file: video, fileAt: 0 }), { thumb: video.poster, video: true })
  assert.deepEqual(postLead({ images: [image], file: { ...video, kind: 'pdf' }, fileAt: 0 }), { thumb: image.src, video: false })
  assert.deepEqual(postLead({ images: [], file: video }), { thumb: video.poster, video: true })
  assert.deepEqual(postLead({ images: [], file: { ...video, poster: undefined } }), { thumb: null, video: true })
  assert.deepEqual(postLead({ images: [], file: { ...video, kind: 'pdf' } }), { thumb: null, video: false })
  assert.deepEqual(postLead({ images: [] }), { thumb: null, video: false })
})

test('a new video thread lands in the catalog with its poster and the video mark', () => {
  const post: Feed = { postId: 5, board: 'random', slug: 'clip', subject: 'clip', kind: 'thread', text: '', images: [], file: video, reply: null, at: 1, closed: false, sunk: false }
  const [card] = bumpCards([], post) ?? []
  assert.equal(card?.thumb, video.poster)
  assert.equal(card?.video, true)
  const [both] = bumpCards([], { ...post, images: [image], fileAt: 0 }) ?? []
  assert.deepEqual([both?.thumb, both?.video], [video.poster, true], 'a video dropped in front of the pictures leads')
  const [after] = bumpCards([{ ...both!, last: [] }], { ...post, postId: 6, kind: 'reply', images: [image], fileAt: 0 }) ?? []
  assert.deepEqual([after?.last?.[0]?.thumb, after?.last?.[0]?.video], [video.poster, true])
})

test('a video a reply leads with has the play mark in the bulletin too', () => {
  const reply: Feed = { postId: 6, board: 'random', slug: 'clip', subject: 'clip', kind: 'reply', text: '', images: [image], file: video, fileAt: 0, reply: null, at: 2, closed: false, sunk: false }
  const cards = bumpCards([], { ...reply, postId: 5, kind: 'thread', file: null, fileAt: null }) ?? []
  const [item] = classifiedThreads([{ color: 'red', cards }], [reply])
  assert.deepEqual(gallery(item!).map((pic) => [pic, isStill(item!, pic)]), [[image.src, false], [video.poster, true]])
})

test('every lead thumb draws a video tile, never a broken image', () => {
  const lead = read('app/board/lead-thumb.tsx')
  assert.match(lead, /const lost = \(\) => \{\s*if \(!side && copy\.lost\(\)\) return\s*picture\.lost\(\)/)
  assert.equal(lead.match(/onError=\{lost\}/g)?.length, 3)
  assert.match(lead, /data-video-tile=""/)
  assert.match(lead, /\{video && \(from \|\| early\) && !again && mark && <PlayMark mark=\{mark\} \/>\}/)
  for (const file of ['app/board/catalog.tsx', 'app/board/thread-row.tsx', 'app/board/ThreadSidebar.tsx', 'app/home/boards-feed.tsx', 'app/home/bulletin-classifieds.tsx', 'app/home/bulletin-terminal.tsx']) {
    assert.match(read(file), /<LeadThumb /, file)
  }
})
