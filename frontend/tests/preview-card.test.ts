import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

const { CARD_INNER, cardWidth, hasSharper, heightUnder, pictureHeight } = await import('../src/shared-components/preview-size.ts')
const { postLead, postPictures } = await import('../src/app/board/lead.ts')

test('one picture keeps its shape up to 200 high', () => {
  assert.equal(pictureHeight(1, { width: 240, height: 160 }), Math.round((CARD_INNER * 160) / 240))
  assert.equal(pictureHeight(1, { width: 160, height: 284 }), 200)
  assert.equal(pictureHeight(1, { width: 1600, height: 90 }), 40)
})

test('pictures side by side have one height, whatever their shapes', () => {
  assert.equal(pictureHeight(2, { width: 160, height: 284 }), pictureHeight(2, { width: 768, height: 160 }))
  assert.ok(pictureHeight(3, { width: 160, height: 160 }) < pictureHeight(2, { width: 160, height: 160 }))
})

test('the card is 300 wide and gives way in a narrow window', () => {
  assert.deepEqual([900, 300, 186.6, 90].map(cardWidth), [300, 300, 186, 150])
})

test('the card stays under the tabs while its words fit there, else it may use the whole window', () => {
  assert.equal(heightUnder(425, 620, 4, 16), 191)
  assert.equal(heightUnder(440, 560, 4, 16), 552)
  assert.equal(heightUnder(425, 620, 4, 20), 612)
})

test('only a picture the server made smaller has a sharper one', () => {
  assert.equal(hasSharper({ width: 160, height: 284 }), true)
  assert.equal(hasSharper({ width: 240, height: 160 }), true)
  assert.equal(hasSharper({ width: 768, height: 160 }), false)
  assert.equal(hasSharper({ width: 498, height: 280 }), false)
  assert.equal(hasSharper({ width: 90, height: 60 }), false)
})

test('the pictures of a post come in its own order, a video as its still', () => {
  const images = [{ id: 'a', src: '/a' }, { id: 'b', src: '/b' }]
  const file = { kind: 'video' as const, name: 'v', size: 1, src: '/v', poster: '/still' }
  assert.deepEqual(postPictures({ images, file, fileAt: 1 }), [{ src: '/a', video: false }, { src: '/still', video: true }, { src: '/b', video: false }])
  assert.deepEqual(postLead({ images, file, fileAt: 0 }), { thumb: '/still', video: true })
  assert.deepEqual(postPictures({ images: [], file: { ...file, poster: undefined } }), [])
  assert.deepEqual(postLead({ images: [], file: { ...file, poster: undefined } }), { thumb: null, video: true })
})
