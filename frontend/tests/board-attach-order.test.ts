import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { arranged, leadFirst, movedIn, orderBody, primaryOf, removedFrom, rowOf, withPrimary } = await import('../src/app/board/attach-order.ts')
const { postLead } = await import('../src/app/board/lead.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const img = (key: string) => ({ key, kind: 'image' })
const vid = { key: 'v', kind: 'video' }
const pdf = { key: 'f', kind: 'pdf' }
const keys = (items: readonly { key: string }[]) => items.map((item) => item.key)

test('the first image is the primary by default and leads the strip', () => {
  assert.deepEqual(keys(leadFirst([vid, img('a'), img('b')])), ['a', 'v', 'b'])
  assert.equal(primaryOf(leadFirst([vid, img('a'), img('b')])), 'a')
  assert.deepEqual(keys(leadFirst([img('a'), vid, img('b')])), ['a', 'v', 'b'])
  assert.deepEqual(keys(leadFirst([pdf, vid])), ['f', 'v'])
})

test('choosing an image moves it to the front and makes it primary', () => {
  const strip = [img('a'), vid, img('b'), img('c')]
  const next = withPrimary(strip, 'c')
  assert.deepEqual(keys(next), ['c', 'a', 'v', 'b'])
  assert.equal(primaryOf(next), 'c')
  assert.deepEqual(keys(withPrimary(strip, 'v')), ['a', 'v', 'b', 'c'], 'a video cannot be the primary')
  assert.deepEqual(keys(withPrimary(strip, 'a')), ['a', 'v', 'b', 'c'])
})

test('a drag in front of the primary lands right after it', () => {
  const strip = [img('a'), img('b'), vid, img('c')]
  assert.deepEqual(keys(movedIn(strip, 'c', 0)), ['a', 'c', 'b', 'v'])
  assert.deepEqual(keys(movedIn(strip, 'v', 0)), ['a', 'v', 'b', 'c'])
  assert.deepEqual(keys(movedIn(strip, 'b', 3)), ['a', 'v', 'c', 'b'])
  assert.deepEqual(keys(movedIn(strip, 'v', 1)), ['a', 'v', 'b', 'c'])
  assert.deepEqual(keys(movedIn(strip, 'a', 2)), ['a', 'b', 'v', 'c'], 'the primary stays first')
  assert.equal(primaryOf(movedIn(strip, 'c', 0)), 'a')
})

test('in the new thread box every tile moves and the first image is the primary', () => {
  const strip = [img('a'), img('b'), vid, img('c')]
  assert.deepEqual(keys(arranged(strip, 'a', 2)), ['b', 'v', 'a', 'c'])
  assert.equal(primaryOf(arranged(strip, 'a', 2)), 'b')
  assert.deepEqual(keys(arranged(strip, 'c', 0)), ['c', 'a', 'b', 'v'])
  assert.deepEqual(keys(arranged(strip, 'v', 0)), ['a', 'v', 'b', 'c'], 'a video never leads the images')
  assert.deepEqual(keys(arranged(strip, 'b', 9)), ['a', 'v', 'c', 'b'])
  assert.deepEqual(keys(arranged(strip, 'gone', 1)), ['a', 'b', 'v', 'c'])
})

test('removing the primary falls back to the first remaining image', () => {
  const strip = [img('a'), vid, img('b'), img('c')]
  const next = removedFrom(strip, 'a')
  assert.deepEqual(keys(next), ['b', 'v', 'c'])
  assert.equal(primaryOf(next), 'b')
  assert.deepEqual(keys(removedFrom([img('a'), vid], 'a')), ['v'])
  assert.equal(primaryOf(removedFrom([img('a'), vid], 'a')), null)
})

test('a video alone has no primary and leads the strip', () => {
  assert.equal(primaryOf([vid]), null)
  assert.deepEqual(keys(movedIn([vid], 'v', 3)), ['v'])
  assert.deepEqual(keys(movedIn([pdf, vid], 'v', 0)), ['v', 'f'])
})

test('the send body keeps the strip order and names the primary', () => {
  assert.deepEqual(
    orderBody([
      { kind: 'image', id: 'i2' },
      { kind: 'video', id: 'v1' },
      { kind: 'image', id: 'i1' }
    ]),
    { imageIds: ['i2', 'i1'], fileId: 'v1', order: ['i2', 'v1', 'i1'], primary: 'i2' }
  )
  assert.deepEqual(orderBody([{ kind: 'video', id: 'v1' }]), { imageIds: [], fileId: 'v1', order: ['v1'] })
  assert.deepEqual(orderBody([{ kind: 'image', id: 'i1' }]), { imageIds: ['i1'], order: ['i1'], primary: 'i1' })
  assert.deepEqual(orderBody([]), { imageIds: [], order: [] })
})

const image = (id: string) => ({ id, src: `/api/chat-images/${id}` })
const clip = { kind: 'video' as const, name: 'clip.mp4', size: 10, src: '/api/chat-videos/v', videoId: 'v', poster: '/api/chat-images/p' }
const voice = { src: '/api/board-audio/a', durationMs: 3000 }
const kinds = (row: ReturnType<typeof rowOf>) => row.map((entry) => (entry.kind === 'image' ? entry.image.id : entry.kind))

test('a post row puts the file at fileAt among the images and voice last', () => {
  const images = [image('a'), image('b'), image('c')]
  assert.deepEqual(kinds(rowOf({ images, file: clip, fileAt: 1, audio: voice })), ['a', 'file', 'b', 'c', 'voice'])
  assert.deepEqual(kinds(rowOf({ images, file: clip, fileAt: 3 })), ['a', 'b', 'c', 'file'])
  assert.deepEqual(kinds(rowOf({ images, file: clip, fileAt: null })), ['a', 'b', 'c', 'file'], 'old posts put the file after the images')
  assert.deepEqual(kinds(rowOf({ images, file: clip })), ['a', 'b', 'c', 'file'])
  assert.deepEqual(kinds(rowOf({ images, file: clip, fileAt: 0 })), ['a', 'file', 'b', 'c'], 'the primary image stays first')
  assert.deepEqual(kinds(rowOf({ images, file: clip, fileAt: 9 })), ['a', 'b', 'c', 'file'])
  assert.deepEqual(kinds(rowOf({ images: [], file: clip, fileAt: 0, audio: voice })), ['file', 'voice'])
  assert.deepEqual(kinds(rowOf({ images: [], file: null, audio: null })), [])
})

test('the lead is still the primary image, else the video poster', () => {
  assert.deepEqual(postLead({ images: [image('a'), image('b')], file: clip }), { thumb: '/api/chat-images/a', video: false })
  assert.deepEqual(postLead({ images: [], file: clip }), { thumb: clip.poster, video: true })
})

test('both strips reorder sideways by a handle and pick the primary by its image', () => {
  const compose = read('app/board/compose.tsx')
  const strip = read('app/board/strip.tsx')
  assert.match(strip, /useReorder\(\{ keys: items\.map\(\(item\) => item\.key\), name: \(key\) => stripName\(items, key\), onMove, axis: 'x', hold: STRIP_HOLD_MS \}\)/)
  assert.match(strip, /aria-label=\{primary \? `\$\{name\}, primary` : `\$\{name\}, make primary`\}/)
  assert.equal(compose.match(/const strip = useStrip\(files, /g)?.length, 2)
  assert.equal(compose.match(/<DragHandle id=\{`[^`]+`\} \{\.\.\.strip\.handle\(item\.key\)\} className=\{(?:TILE_HANDLE|MEDIA_HANDLE)\} \/>/g)?.length, 2)
  assert.equal(compose.match(/<PrimaryButton /g)?.length, 2)
  assert.equal(compose.match(/\{strip\.status\}/g)?.length, 2)
  assert.match(compose, /\.\.\.orderBody\(made\)/)
  assert.match(compose, /return leadFirst\(\[\.\.\.kept, \.\.\.fits\]\)/)
  assert.match(compose, /return leadFirst\(media\)\.map\(/)
  assert.equal(compose.match(/strip\.primary === item\.key && 'border-primaryBlue'/g)?.length, 2)
  assert.doesNotMatch(`${compose}${strip}`, /RiStar/)
  assert.doesNotMatch(`${compose}${strip}`, /move (left|right)|RiArrowLeftSLine|RiArrowRightSLine/)
})
