import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

const { CARD_INNER, cardWidth, clearHeight, fitCard, hasSharper, heightUnder, pictureHeight, roomLeft } = await import('../src/shared-components/preview-size.ts')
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

test('the card stays under the tabs while a picture and some words fit there, else it may use the whole window', () => {
  assert.equal(heightUnder(385, 900, 4, 16), 511)
  assert.equal(heightUnder(425, 620, 4, 16), 612)
  assert.equal(heightUnder(440, 560, 4, 16), 552)
  assert.equal(heightUnder(385, 640, 4, 20), 632)
})

test('a short room takes the picture down to where it is still clear, then the words line by line, then the rest of the picture', () => {
  for (const line of [16, 17, 20, 24]) {
    const card = (room: number, height = 200, quoted = 0) => fitCard(room, { height, clear: clearHeight(1, height) }, ({ words, quote }) => 60 + words * line + Math.min(quote, quoted) * line)
    const whole = 260 + 5 * line
    assert.deepEqual(card(whole), { words: 5, quote: 2, height: 200 })
    assert.deepEqual(card(whole - 90), { words: 5, quote: 2, height: 110 })
    assert.equal(card(whole - 91).words, 4)
    assert.deepEqual(card(170), { words: 0, quote: 0, height: 110 })
    assert.deepEqual(card(150), { words: 0, quote: 0, height: 90 })
    let last = 6
    for (let room = whole; room > 60; room--) {
      const now = card(room, 200, 2)
      assert.ok(now.words <= last && (now.height >= 110 || now.words === 0), `${line} ${room}`)
      last = now.words
    }
    assert.equal(card(60 + 3 * line, 0).words, 3)
  }
  assert.equal(clearHeight(1, 59), 59)
  assert.equal(clearHeight(3, 110), 110)
  assert.equal(clearHeight(2, 140), 140)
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

test('a news card stands left of its row, else in the taller room under or over it', () => {
  const page = { width: 1280, height: 800 }
  assert.deepEqual(roomLeft({ left: 312, top: 500, bottom: 524 }, page, 8, 4), { width: 300, maxHeight: 792 })
  assert.deepEqual(roomLeft({ left: 311, top: 500, bottom: 524 }, page, 8, 4), { width: 300, maxHeight: 488 })
  assert.deepEqual(roomLeft({ left: 10, top: 200, bottom: 224.5 }, { width: 260, height: 800 }, 8, 4), { width: 252, maxHeight: 563 })
})
