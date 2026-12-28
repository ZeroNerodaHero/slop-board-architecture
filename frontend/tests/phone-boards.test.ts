import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { allowedCards, latestOf } = await import('../src/app/home/board-latest.ts')
const { firstTries, pictureBack, pictureDrawn, pictureLayers, pictureLost, picturePassed, picturesWaited } = await import('../src/app/home/picture-tries.ts')

const card = (opNum: number, createdAt: number, more = {}) => ({
  slug: `t${opNum}`,
  board: 'random',
  subject: `thread ${opNum}`,
  opNum,
  createdAt,
  bumpedAt: createdAt,
  replies: 0,
  images: 0,
  views: 0,
  sticky: false,
  sunk: false,
  excerpt: '',
  thumb: null,
  ...more
})

test('the latest thread is the newest one, not the last bumped', () => {
  const latest = latestOf([card(1, 10, { bumpedAt: 99, sticky: true }), card(3, 30), card(2, 20)])
  assert.equal(latest?.thread.opNum, 3)
  assert.equal(latest?.words, 'thread 3')
})

test('a tile takes the newest thread picture, and stays plain without one', () => {
  assert.equal(latestOf([card(1, 10, { thumb: '/old.png' }), card(2, 20, { thumb: '/new.png' }), card(3, 30)])?.images[0], '/new.png')
  assert.deepEqual(latestOf([card(3, 30)])?.images, [])
  assert.equal(latestOf([]), null)
})

test('a thread with no subject shows its first line, then its number', () => {
  assert.equal(latestOf([card(4, 1, { subject: ' ', excerpt: '\n hello there\nmore' })])?.words, 'hello there')
  assert.equal(latestOf([card(4, 1, { subject: '' })])?.words, 'no.4')
})

test('a thread with a hidden word gives neither the words nor the picture', () => {
  const old = card(1, 10, { thumb: '/old.png' })
  const filters = { words: ['spoiler'] }
  for (const more of [{ subject: 'big SPOILER' }, { excerpt: 'a **Spoiler** here' }]) {
    const cards = [old, card(2, 20, { thumb: '/hidden.png', ...more })]
    assert.equal(latestOf(cards)?.images[0], '/hidden.png')
    const latest = latestOf(allowedCards(cards, filters))
    assert.equal(latest?.thread.opNum, 1)
    assert.equal(latest?.words, 'thread 1')
    assert.equal(latest?.images[0], '/old.png')
    assert.equal(latestOf(allowedCards(cards.slice(1), filters)), null)
    assert.deepEqual(allowedCards(cards, { words: [] }), cards)
  }
})

test('the phone boards wait for the filters', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(src, /ready \? latestOf\(allowedCards\(cards, filters\)\) : null/)
})

test('a tile is a link that opens its board in one tap, and says so', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.equal(src.match(/<Link\b/g)?.length, 1)
  assert.match(src, /<Tooltip content=\{`open \/\$\{board\.slug\}\/`\}>\s+<Link\s+to=\{`\/board\/\$\{board\.slug\}`\}/)
  assert.match(src, /aria-label=\{`open \/\$\{board\.slug\}\/\$\{live \? /)
  assert.doesNotMatch(src.slice(src.indexOf('function BoardTile'), src.indexOf('type MapProps')), /aria-pressed|onClick/)
})

const read = (file: string) => readFileSync(new URL(`../src/app/home/${file}`, import.meta.url), 'utf8')

test('the phone boards page has no counter rows, and a feed of the 6 newest posts under the map', () => {
  assert.doesNotMatch(read('phone-boards.tsx'), /<dl/)
  assert.match(read('phone-boards.tsx'), /<BoardMap [^>]*\/>\s+<PhoneFeed /)
  assert.match(read('phone-boards-feed.tsx'), /const ROWS = 6\n/)
  assert.match(read('phone-boards-feed.tsx'), /to=\{`\/board\/\$\{post\.board\}\/\$\{post\.slug\}#p\$\{post\.postId\}`\}/)
})

test('a feed row never tells who wrote the post', () => {
  assert.doesNotMatch(read('phone-boards-feed.tsx'), /author|Avatar|BuryMark|Face/)
})

test('an empty board shows its slug and nothing else', () => {
  const src = read('phone-boards.tsx')
  assert.doesNotMatch(src, /empty|dashed/)
  assert.match(src, /const live = board\.threads > 0/)
  assert.match(src, /\{live && \(\s+<span aria-hidden className=\{cn\('absolute right-/)
})

test('a tile age is the last post on the board, not the newest thread', () => {
  assert.equal(latestOf([card(1, 10, { lastPostAt: 90 }), card(2, 20, { lastPostAt: 20 })])?.at, 90)
})

test('the picture behind a count stands still', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(src, /<BoardPicture srcs=\{latest\.images\} [^>]*mark=\{null\} still \/>/)
})

const PICTURES = ['/c.png', '/b.png', '/a.png']
const look = (tries: ReturnType<typeof firstTries>, srcs = PICTURES) => {
  const { layers, spare } = pictureLayers(tries, srcs)
  return { layers: layers.map(({ src }) => src), spare }
}
const allLost = (tries: ReturnType<typeof firstTries>, srcs = PICTURES) => srcs.reduce((was, src) => pictureLost(was, srcs, src, false), tries)

test('a picture that fails gives way to the next one of that board, then to the bury', () => {
  assert.deepEqual(latestOf([card(1, 10, { thumb: '/a.png' }), card(2, 20, { thumb: '/b.png' }), card(3, 30, { thumb: '/c.png' })])?.images, PICTURES)
  assert.deepEqual(look(firstTries()), { layers: ['/c.png'], spare: false })
  const one = pictureLost(firstTries(), PICTURES, '/c.png', false)
  assert.deepEqual(look(one), { layers: ['/b.png'], spare: false })
  assert.deepEqual(look(allLost(one)), { layers: [], spare: true })
  assert.deepEqual(look(firstTries(), []), { layers: [], spare: true })
})

test('a drawn picture stays while a newer one comes back and when that one fails again', () => {
  const drawn = pictureDrawn(pictureLost(firstTries(), PICTURES, '/c.png', false), '/b.png')
  assert.deepEqual(picturesWaited(drawn, PICTURES), ['/c.png'])
  const tries = pictureBack(drawn, PICTURES, '/c.png')
  assert.deepEqual(look(tries), { layers: ['/b.png', '/c.png'], spare: false })
  assert.equal(pictureLayers(tries, PICTURES).layers[0]?.key, pictureLayers(drawn, PICTURES).layers[0]?.key)
  assert.deepEqual(look(pictureLost(tries, PICTURES, '/c.png', false)), { layers: ['/b.png'], spare: false })
  assert.deepEqual(look(pictureDrawn(tries, '/c.png')), { layers: ['/c.png'], spare: false })
  assert.deepEqual(look(tries, ['/c.png']).layers, ['/c.png'])
})

test('eight newer pictures that fail do not take a drawn one away, and no ninth is asked for', () => {
  const newer = Array.from({ length: 8 }, (_, at) => `/new${at}.png`)
  const lost = allLost(firstTries(), newer)
  assert.deepEqual(look(pictureDrawn(lost, '/c.png'), [...newer, ...PICTURES]), { layers: ['/c.png'], spare: false })
  assert.deepEqual(look(lost, [...newer, ...PICTURES]), { layers: [], spare: true })
})

test('after an outage the newest picture is waited for, with the bury under it until it is drawn', () => {
  const lost = allLost(firstTries())
  assert.deepEqual(picturesWaited(lost, PICTURES), ['/c.png'])
  const tries = pictureBack(lost, PICTURES, '/c.png')
  assert.deepEqual(look(tries), { layers: ['/c.png'], spare: true })
  assert.deepEqual(picturesWaited(tries, PICTURES), [])
  assert.deepEqual(look(pictureDrawn(tries, '/c.png')), { layers: ['/c.png'], spare: false })
  assert.notEqual(pictureLayers(tries, PICTURES).layers[0]?.key, pictureLayers(firstTries(), PICTURES).layers[0]?.key)
})

test('a picture that does not come back lets the next one be waited for too', () => {
  const passed = picturePassed(allLost(firstTries()), PICTURES, '/c.png')
  assert.deepEqual(look(passed), { layers: [], spare: true })
  assert.deepEqual(picturesWaited(passed, PICTURES), ['/c.png', '/b.png'])
  const next = pictureBack(passed, PICTURES, '/b.png')
  assert.deepEqual(look(next), { layers: ['/b.png'], spare: true })
  assert.deepEqual(picturesWaited(pictureDrawn(next, '/b.png'), PICTURES), ['/c.png'])
  assert.deepEqual(look(pictureBack(pictureDrawn(next, '/b.png'), PICTURES, '/c.png')).layers, ['/b.png', '/c.png'])
})

test('no more than the eight newest pictures are waited for', () => {
  const srcs = Array.from({ length: 12 }, (_, at) => `/${at}.png`)
  const none = srcs.reduce((was, src) => picturePassed(was, srcs, src), allLost(firstTries(), srcs))
  assert.deepEqual(picturesWaited(none, srcs), srcs.slice(0, 8))
})

test('an older picture that is still loading is not started again when a newer one comes back', () => {
  const tries = pictureLost(firstTries(), PICTURES, '/c.png', false)
  const key = pictureLayers(tries, PICTURES).layers[0]?.key
  const again = pictureBack(tries, PICTURES, '/c.png')
  assert.deepEqual(look(again), { layers: ['/b.png', '/c.png'], spare: false })
  assert.equal(pictureLayers(again, PICTURES).layers[0]?.key, key)
  assert.deepEqual(look(pictureLost(again, PICTURES, '/c.png', false)).layers, ['/b.png'])
  assert.deepEqual(look(pictureDrawn(again, '/c.png')).layers, ['/c.png'])
  assert.deepEqual(look(pictureDrawn(again, '/b.png')).layers, ['/b.png', '/c.png'])
})

test('nothing more is asked for in a hidden tab until a picture comes back or is given up', () => {
  const hidden = pictureLost(firstTries(), PICTURES, '/c.png', true)
  assert.deepEqual(look(hidden), { layers: [], spare: true })
  assert.deepEqual(picturesWaited(hidden, PICTURES), ['/c.png'])
  assert.deepEqual(look(pictureLost(pictureDrawn(firstTries(), '/a.png'), PICTURES, '/c.png', true)).layers, ['/a.png'])
  assert.deepEqual(look(pictureBack(hidden, PICTURES, '/c.png')).layers, ['/c.png'])
  assert.deepEqual(look(picturePassed(hidden, PICTURES, '/c.png')).layers, ['/b.png'])
})

test('the boards pictures wait until the page is near', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  const picture = readFileSync(new URL('../src/app/home/board-picture.tsx', import.meta.url), 'utf8')
  assert.match(src, /\{near && !!latest\?\.images\.length && \(/)
  assert.match(picture, /\{near &&\s+shown\.layers\.map/)
  assert.match(src, /const near = useShownOnce\(box\)/)
})
