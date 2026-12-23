import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { allowedCards, latestOf } = await import('../src/app/home/board-latest.ts')
const { firstTries, pictureDrawn, pictureLayers, pictureLost, triedAgain } = await import('../src/app/home/picture-tries.ts')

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

test('the phone boards wait for the filters, and hidden threads are not a failed load', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(src, /ready \? latestOf\(allowedCards\(cards, filters\)\) : null/)
  assert.match(src, /settled=\{settled && ready\}/)
  assert.match(src, /hidden \? 'no threads match' : /)
})

test('a tap on a tile only peeks, and the strip is what opens the board', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.equal(src.match(/<Link /g)?.length, 1)
  assert.match(src, /<Link id="home-boards-open" to=\{`\/board\/\$\{board\.slug\}`\}/)
  for (const [, name] of src.matchAll(/<GeneratedAvatar name=\{([^}]+\})/g)) assert.equal(name, '`no.${thread.opNum}')
})

test('the picture behind a count stands still, and the one in the strip does when motion is reduced', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(src, /<BoardPicture srcs=\{latest\.images\} [^>]*mark=\{null\} still \/>/)
  assert.match(src, /const still = useReducedMotion\(\)/)
  assert.match(src, /mark="sm"\s+still=\{still\}/)
})

test('the chosen board is kept for the way back', async () => {
  const { keepBoard, keptBoard } = await import('../src/app/home/kept-board.ts')
  assert.equal(keptBoard(), '')
  keepBoard('music')
  assert.equal(keptBoard(), 'music')
})

const PICTURES = ['/c.png', '/b.png', '/a.png']
const look = (tries: ReturnType<typeof firstTries>, srcs = PICTURES) => {
  const { layers, spare } = pictureLayers(tries, srcs)
  return { layers: layers.map(({ src }) => src), spare }
}
const allLost = (tries: ReturnType<typeof firstTries>, srcs = PICTURES) => srcs.reduce((was, src) => pictureLost(was, src, was.round), tries)

test('a picture that fails gives way to the next one of that board, then to the bury', () => {
  assert.deepEqual(latestOf([card(1, 10, { thumb: '/a.png' }), card(2, 20, { thumb: '/b.png' }), card(3, 30, { thumb: '/c.png' })])?.images, PICTURES)
  assert.deepEqual(look(firstTries(0)), { layers: ['/c.png'], spare: false })
  const one = pictureLost(firstTries(0), '/c.png', 0)
  assert.deepEqual(look(one), { layers: ['/b.png'], spare: false })
  assert.deepEqual(look(allLost(one)), { layers: [], spare: true })
  assert.deepEqual(look(firstTries(0), []), { layers: [], spare: true })
})

test('a drawn picture stays while a newer one is tried and when that one fails', () => {
  const drawn = pictureDrawn(pictureLost(firstTries(0), '/c.png', 0), '/b.png')
  const tries = triedAgain(drawn, PICTURES, 1)
  assert.deepEqual(look(tries), { layers: ['/b.png', '/c.png'], spare: false })
  assert.equal(pictureLayers(tries, PICTURES).layers[0]?.key, pictureLayers(drawn, PICTURES).layers[0]?.key)
  assert.deepEqual(look(pictureLost(tries, '/c.png', 1)), { layers: ['/b.png'], spare: false })
  assert.deepEqual(look(pictureDrawn(tries, '/c.png')), { layers: ['/c.png'], spare: false })
  assert.deepEqual(look(tries, ['/c.png']).layers, ['/c.png'])
})

test('eight newer pictures that fail do not take a drawn one away, and no ninth is asked for', () => {
  const newer = Array.from({ length: 8 }, (_, at) => `/new${at}.png`)
  const lost = allLost(firstTries(0), newer)
  assert.deepEqual(look(pictureDrawn(lost, '/c.png'), [...newer, ...PICTURES]), { layers: ['/c.png'], spare: false })
  assert.deepEqual(look(lost, [...newer, ...PICTURES]), { layers: [], spare: true })
})

test('after an outage each picture is tried once a round, with the bury under it until one draws', () => {
  const tries = triedAgain(allLost(firstTries(0)), PICTURES, 1)
  assert.deepEqual(look(tries), { layers: ['/c.png'], spare: true })
  assert.deepEqual(look(allLost(tries)), { layers: [], spare: true })
  assert.deepEqual(look(pictureDrawn(tries, '/c.png')), { layers: ['/c.png'], spare: false })
})

test('a request left over from the outage does not use up the new try', () => {
  const before = pictureLayers(firstTries(0), PICTURES).layers[0]
  const late = pictureLost(triedAgain(firstTries(0), PICTURES, 1), '/c.png', 0)
  const after = pictureLayers(late, PICTURES).layers[0]
  assert.equal(after?.src, '/c.png')
  assert.notEqual(after?.key, before?.key)
  assert.deepEqual(look(pictureLost(late, '/c.png', 1)).layers, ['/b.png'])
})

test('pictures are tried again when online, back in view, or a board is tapped', () => {
  const read = (file: string) => readFileSync(new URL(`../src/app/home/${file}`, import.meta.url), 'utf8')
  const picture = read('board-picture.tsx')
  assert.match(picture, /window\.addEventListener\('online', again\)/)
  assert.match(picture, /document\.addEventListener\('visibilitychange', again\)/)
  assert.match(picture, /if \(navigator\.onLine && document\.visibilityState === 'visible'\) setRound/)
  assert.match(read('phone-boards.tsx'), /setAsked\(slug\)\s+tryPictures\(\)/)
})

test('the strip stays on screen, and only a real failure offers another try', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(src, /"sticky bottom-/)
  assert.match(src, /\{failed \? \([\s\S]*threads did not load[\s\S]*id="home-boards-retry"[\s\S]*\) : \(/)
  assert.match(src, /'no threads to show' : 'no threads yet'/)
})

test('the boards pictures wait until the page is near', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  const picture = readFileSync(new URL('../src/app/home/board-picture.tsx', import.meta.url), 'utf8')
  assert.match(src, /\{near && !!latest\?\.images\.length && \(/)
  assert.match(src, /\{near && <img /)
  assert.match(src, /near=\{near\}\s+spare=/)
  assert.match(picture, /\{near &&\s+shown\.layers\.map/)
  assert.match(src, /const near = useShownOnce\(box\)/)
})
