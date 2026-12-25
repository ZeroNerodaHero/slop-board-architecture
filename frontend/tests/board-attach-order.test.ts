import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { orderBody, primaryOf, rowOf, withPrimary } = await import('../src/app/board/attach-order.ts')
const { postLead } = await import('../src/app/board/lead.ts')
const { moveKeyed } = await import('../src/infra/media-row.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const img = (key: string) => ({ key, kind: 'image' })
const vid = { key: 'v', kind: 'video' }
const pdf = { key: 'f', kind: 'pdf' }
const keys = (items: readonly { key: string }[]) => items.map((item) => item.key)

test('the primary is the first picture or video in the row', () => {
  assert.equal(primaryOf([img('a'), vid, img('b')]), 'a')
  assert.equal(primaryOf([vid, img('a')]), 'v')
  assert.equal(primaryOf([pdf, img('a'), vid]), 'a', 'a pdf in front is passed over')
  assert.equal(primaryOf([vid]), 'v')
  assert.equal(primaryOf([pdf]), null)
  assert.equal(primaryOf([]), null)
})

test('choosing a picture or a video moves it to the front', () => {
  const strip = [img('a'), vid, img('b'), img('c')]
  assert.deepEqual(keys(withPrimary(strip, 'c')), ['c', 'a', 'v', 'b'])
  assert.deepEqual(keys(withPrimary(strip, 'v')), ['v', 'a', 'b', 'c'])
  assert.deepEqual(keys(withPrimary(strip, 'a')), ['a', 'v', 'b', 'c'])
  assert.deepEqual(keys(withPrimary([img('a'), pdf], 'f')), ['a', 'f'], 'a pdf cannot be the primary')
})

test('every tile stays where it is dropped, whatever it is', () => {
  for (const strip of [[img('a'), vid], [img('a'), img('b'), img('c'), vid], [pdf, img('a')]])
    for (const { key } of strip)
      for (let to = 0; to < strip.length; to += 1) {
        const moved = moveKeyed(strip, key, to)
        assert.equal(moved[to]?.key, key)
        assert.deepEqual(keys(moved).filter((one) => one !== key), keys(strip).filter((one) => one !== key))
        assert.equal(primaryOf(moved), moved.find((item) => item.kind !== 'pdf')?.key)
      }
})

test('the send body keeps the strip order', () => {
  assert.deepEqual(
    orderBody([
      { kind: 'video', id: 'v1' },
      { kind: 'image', id: 'i2' },
      { kind: 'image', id: 'i1' }
    ]),
    { imageIds: ['i2', 'i1'], fileId: 'v1', order: ['v1', 'i2', 'i1'] }
  )
  assert.deepEqual(orderBody([{ kind: 'video', id: 'v1' }]), { imageIds: [], fileId: 'v1', order: ['v1'] })
  assert.deepEqual(orderBody([{ kind: 'image', id: 'i1' }]), { imageIds: ['i1'], order: ['i1'] })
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
  assert.deepEqual(kinds(rowOf({ images, file: clip, fileAt: 0 })), ['file', 'a', 'b', 'c'], 'a file can stand first')
  assert.deepEqual(kinds(rowOf({ images, file: clip, fileAt: 9 })), ['a', 'b', 'c', 'file'])
  assert.deepEqual(kinds(rowOf({ images: [], file: clip, fileAt: 0, audio: voice })), ['file', 'voice'])
  assert.deepEqual(kinds(rowOf({ images: [], file: null, audio: null })), [])
})

test('the lead is the first picture or video of the row', () => {
  const images = [image('a'), image('b')]
  const still = { thumb: clip.poster, video: true }
  const first = { thumb: '/api/chat-images/a', video: false }
  assert.deepEqual(postLead({ images, file: clip, fileAt: 0 }), still)
  assert.deepEqual(postLead({ images, file: clip, fileAt: 1 }), first)
  assert.deepEqual(postLead({ images, file: clip }), first, 'an old post has no place for its video')
  assert.deepEqual(postLead({ images, file: { ...clip, kind: 'pdf' }, fileAt: 0 }), first)
  assert.deepEqual(postLead({ images, file: { ...clip, poster: undefined }, fileAt: 0 }), first, 'a video with no still leaves the picture as the lead')
  assert.deepEqual(postLead({ images: [], file: clip }), still)
})

test('both strips reorder sideways by a handle and pick the primary by its image', () => {
  const compose = read('app/board/compose.tsx')
  const strip = read('app/board/strip.tsx')
  assert.match(strip, /useReorder\(\{ keys: items\.map\(\(item\) => item\.key\), name: \(key\) => stripName\(items, key\), onMove, axis: 'x', hold: STRIP_HOLD_MS, glide: true \}\)/)
  assert.match(strip, /aria-label=\{primary \? `\$\{name\}, primary` : `\$\{name\}, make primary`\}/)
  assert.equal(compose.match(/const strip = useStrip\(files, /g)?.length, 2)
  assert.equal(compose.match(/<DragHandle id=\{`[^`]+`\} \{\.\.\.strip\.handle\(item\.key\)\} className=\{(?:TILE_HANDLE|MEDIA_HANDLE)\} \/>/g)?.length, 3)
  assert.equal(compose.match(/\{\.\.\.strip\.tile\(item\.key\)\}/g)?.length, 3)
  assert.equal(compose.match(/<PrimaryButton /g)?.length, 2)
  assert.equal(compose.match(/\{strip\.status\}/g)?.length, 2)
  assert.match(compose, /\.\.\.orderBody\(made\)/)
  assert.equal(compose.match(/strip\.primary === item\.key && 'border-primaryBlue'/g)?.length, 2)
  assert.doesNotMatch(`${compose}${strip}`, /RiStar/)
  assert.doesNotMatch(`${compose}${strip}`, /move (left|right)|RiArrowLeftSLine|RiArrowRightSLine/)
})
