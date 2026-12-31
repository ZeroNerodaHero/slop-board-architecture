import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { frameTimes, lookedAt, shotOf, toLookAt } = await import('../src/app/board/picked-video.ts')
const { posterSrc, videoSrc } = await import('../src/infra/chat-video.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const file = new File(['x'], 'clip.mp4', { type: 'video/mp4' })
const picked = { key: 'a', kind: 'video', url: 'blob:a', file, id: null as string | null }
const kept = { key: 'a', kind: 'video', url: '', file: { name: 'clip.mp4' }, id: 'made' as string | null, thumb: 'data:image/jpeg;base64,x' }

test('a picked video plays from the device, with no upload', () => {
  assert.deepEqual(shotOf(picked), { frame: null, play: { id: 'blob:a', poster: '' }, word: null })
  assert.deepEqual(shotOf({ ...picked, id: 'made', thumb: 'data:image/jpeg;base64,x' }).play, { id: 'blob:a', poster: 'data:image/jpeg;base64,x' })
  assert.equal(toLookAt(picked), 'blob:a')
  assert.equal(toLookAt({ ...picked, plays: true, id: 'made' }), null)
})

test('a format that cannot play says so until the uploaded version is known to play', () => {
  const cant = lookedAt(picked, 'blob:a', { plays: false, thumb: null })
  assert.deepEqual(shotOf(cant), { frame: null, play: null, word: "can't play here" })
  assert.equal(toLookAt(cant), null, 'nothing to look at before the upload is back')
  const back = { ...cant, id: 'made' }
  assert.equal(toLookAt(back), '/api/board-files/made')
  assert.equal(shotOf(back).play, null, 'no play mark before the version is known to play')
  assert.deepEqual(shotOf(lookedAt(back, '/api/board-files/made', { plays: true, thumb: null })), {
    frame: '/api/board-files/made?poster=1',
    play: { id: '/api/board-files/made', poster: '/api/board-files/made?poster=1' },
    word: null
  })
  assert.equal(shotOf(lookedAt(back, '/api/board-files/made', { plays: false, thumb: null })).word, "can't play here")
})

test('a draft opened after a reload plays the upload, or asks for the file again', () => {
  assert.equal(shotOf(kept).play?.id, '/api/board-files/made')
  assert.equal(shotOf(kept).frame, 'data:image/jpeg;base64,x')
  const lost = { ...kept, id: null, gone: true }
  assert.deepEqual(shotOf(lost), { frame: 'data:image/jpeg;base64,x', play: null, word: 're-add' })
  assert.equal(toLookAt(lost), null)
  assert.equal(shotOf(lookedAt(kept, '/api/board-files/made', { plays: 'gone', thumb: null })).word, 're-add')
})

test('a look that comes back late changes nothing', () => {
  const again = { ...picked, url: 'blob:b' }
  assert.equal(lookedAt(again, 'blob:a', { plays: false, thumb: null }), again)
})

test('the frame is taken where the posted poster is, then further in', () => {
  assert.deepEqual(frameTimes(8), [1, 2, 4, 6, 0])
  assert.deepEqual(frameTimes(0.4), [0.1, 0.2, 0.30000000000000004, 0])
  assert.deepEqual(frameTimes(Infinity), [1, 0.1])
})

test('the player takes a picked address as it is and still names a posted one by its id', () => {
  assert.equal(videoSrc('blob:a'), 'blob:a')
  assert.equal(videoSrc('/api/board-files/made'), '/api/board-files/made')
  assert.equal(posterSrc('data:image/jpeg;base64,x'), 'data:image/jpeg;base64,x')
  assert.equal(videoSrc('//other.site/a'), '/api/chat-videos/%2F%2Fother.site%2Fa')
  assert.equal(posterSrc('abc'), '/api/chat-images/abc')
})

test('both boxes use the posted player, and it goes with the draft', () => {
  const compose = read('app/board/compose.tsx')
  assert.match(read('app/board/picked-shot.tsx'), /<MediaView items=\{items\} at=\{0\} onClose=\{onClose\} \/>/)
  assert.equal(compose.match(/<PickedPlayer /g)?.length, 2)
  assert.match(compose, /const playing = opening && files\.some\(\(item\) => item\.key === opening\.key\) \? opening\.video : null/)
  assert.match(read('shared-components/MediaView.tsx'), /onClose=\{\(e\) => \{\s*e\.stopPropagation\(\);[^}]*\n\s*onClose\(/)
})
