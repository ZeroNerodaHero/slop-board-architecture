import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { allowedCards, latestOf } = await import('../src/app/home/board-latest.ts')
const { onPictureMoments } = await import('../src/app/home/picture-moments.ts')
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
  assert.doesNotMatch(read('phone-boards.tsx'), /totalRows|site stats|<dl/)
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
const allLost = (tries: ReturnType<typeof firstTries>, srcs = PICTURES) => srcs.reduce((was, src) => pictureLost(was, srcs, src, was.round, 'again'), tries)

test('a picture that fails gives way to the next one of that board, then to the bury', () => {
  assert.deepEqual(latestOf([card(1, 10, { thumb: '/a.png' }), card(2, 20, { thumb: '/b.png' }), card(3, 30, { thumb: '/c.png' })])?.images, PICTURES)
  assert.deepEqual(look(firstTries(0)), { layers: ['/c.png'], spare: false })
  const one = pictureLost(firstTries(0), PICTURES, '/c.png', 0, 'again')
  assert.deepEqual(look(one), { layers: ['/b.png'], spare: false })
  assert.deepEqual(look(allLost(one)), { layers: [], spare: true })
  assert.deepEqual(look(firstTries(0), []), { layers: [], spare: true })
})

test('a drawn picture stays while a newer one is tried and when that one fails', () => {
  const drawn = pictureDrawn(pictureLost(firstTries(0), PICTURES, '/c.png', 0, 'again'), '/b.png')
  const tries = triedAgain(drawn, PICTURES, 1)
  assert.deepEqual(look(tries), { layers: ['/b.png', '/c.png'], spare: false })
  assert.equal(pictureLayers(tries, PICTURES).layers[0]?.key, pictureLayers(drawn, PICTURES).layers[0]?.key)
  assert.deepEqual(look(pictureLost(tries, PICTURES, '/c.png', 1, 'again')), { layers: ['/b.png'], spare: false })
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
  const late = pictureLost(triedAgain(firstTries(0), PICTURES, 1), PICTURES, '/c.png', 0, 'again')
  const after = pictureLayers(late, PICTURES).layers[0]
  assert.equal(after?.src, '/c.png')
  assert.notEqual(after?.key, before?.key)
  assert.deepEqual(look(pictureLost(late, PICTURES, '/c.png', 1, 'again')).layers, ['/b.png'])
})

test('an older picture that is still loading is not started again by a new try', () => {
  const tries = pictureLost(firstTries(0), PICTURES, '/c.png', 0, 'again')
  const key = pictureLayers(tries, PICTURES).layers[0]?.key
  const again = triedAgain(tries, PICTURES, 1)
  assert.deepEqual(look(again), { layers: ['/b.png', '/c.png'], spare: false })
  assert.equal(pictureLayers(again, PICTURES).layers[0]?.key, key)
  const lost = pictureLost(again, PICTURES, '/c.png', 1, 'again')
  assert.deepEqual(look(lost).layers, ['/b.png'])
  assert.equal(pictureLayers(triedAgain(lost, PICTURES, 2), PICTURES).layers[0]?.key, key)
  assert.deepEqual(look(pictureDrawn(again, '/c.png')).layers, ['/c.png'])
  assert.deepEqual(look(pictureDrawn(again, '/b.png')).layers, ['/b.png', '/c.png'])
})

test('every download under way goes on through new tries, the newest on top', () => {
  let tries = pictureLost(triedAgain(firstTries(0), ['/a.png'], 1), PICTURES, '/c.png', 1, 'again')
  tries = { ...tries, loading: ['/a.png'] }
  const keys = pictureLayers(tries, PICTURES).layers.map(({ key }) => key)
  assert.deepEqual(look(tries).layers, ['/a.png', '/b.png'])
  const again = triedAgain(tries, PICTURES, 2)
  assert.deepEqual(look(again).layers, ['/a.png', '/b.png', '/c.png'])
  assert.deepEqual(pictureLayers(again, PICTURES).layers.slice(0, 2).map(({ key }) => key), keys)
  assert.deepEqual(look(pictureLost(again, PICTURES, '/a.png', 2, 'stop')).layers, ['/b.png', '/c.png'])
  assert.deepEqual(look(pictureDrawn(again, '/b.png')).layers, ['/b.png', '/c.png'])
})

test('a loss that lands together with a new try still starts a new request', () => {
  const key = pictureLayers(firstTries(0), PICTURES).layers[0]?.key
  const both = triedAgain(pictureLost(firstTries(0), PICTURES, '/c.png', 0, 'again'), PICTURES, 1)
  const top = pictureLayers(both, PICTURES).layers.at(-1)
  assert.equal(top?.src, '/c.png')
  assert.notEqual(top?.key, key)
})

test('a leftover request that fails offline is not asked for again, and nothing more is asked for in a hidden tab', () => {
  const tries = triedAgain(firstTries(0), PICTURES, 1)
  assert.deepEqual(look(pictureLost(tries, PICTURES, '/c.png', 0, 'next')).layers, ['/b.png'])
  const hidden = pictureLost(tries, PICTURES, '/c.png', 0, 'stop')
  assert.deepEqual(look(hidden), { layers: [], spare: true })
  assert.deepEqual(look(pictureLost(pictureDrawn(tries, '/a.png'), PICTURES, '/c.png', 1, 'stop')).layers, ['/a.png'])
  assert.deepEqual(look(triedAgain(hidden, PICTURES, 2)).layers, ['/c.png'])
})

test('after online or a tab return pictures are tried at 0, 2, 6 and 15 seconds, then no more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const line = { onLine: true }
  const frame = new EventTarget()
  const was = new Map(['window', 'document', 'navigator'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  for (const [name, value] of Object.entries({ window: frame, document: page, navigator: line })) Object.defineProperty(globalThis, name, { value, configurable: true })
  t.after(() => {
    for (const [name, old] of was) {
      if (old) Object.defineProperty(globalThis, name, old)
      else Reflect.deleteProperty(globalThis, name)
    }
  })
  let tries = 0
  const stop = onPictureMoments(() => (tries += 1))
  const triesAt = (gaps: number[]) =>
    gaps.map((gap) => {
      for (let left = gap; left > 0; left -= 100) t.mock.timers.tick(Math.min(100, left))
      return tries
    })
  const online = () => frame.dispatchEvent(new Event('online'))
  const turned = (state: string) => {
    page.visibilityState = state
    page.dispatchEvent(new Event('visibilitychange'))
  }
  assert.deepEqual(triesAt([300_000]), [0])
  online()
  assert.deepEqual(triesAt([0, 1_999, 1, 3_999, 1, 8_999, 1, 300_000]), [1, 1, 2, 2, 3, 3, 4, 4])
  tries = 0
  online()
  turned('hidden')
  assert.deepEqual(triesAt([300_000]), [1])
  turned('visible')
  assert.deepEqual(triesAt([300_000]), [5])
  tries = 0
  turned('visible')
  assert.deepEqual(triesAt([1_000]), [1])
  online()
  assert.deepEqual(triesAt([1_999, 1, 4_000, 9_000, 300_000]), [2, 3, 4, 5, 5])
  tries = 0
  online()
  line.onLine = false
  assert.deepEqual(triesAt([300_000]), [1])
  line.onLine = true
  online()
  stop()
  online()
  turned('visible')
  assert.deepEqual(triesAt([300_000]), [2])
})

test('the pictures are tried again at every picture moment', () => {
  const src = readFileSync(new URL('../src/app/home/board-picture.tsx', import.meta.url), 'utf8')
  assert.match(src, /useEffect\(\(\) => onPictureMoments\(again\), \[again\]\)/)
})

test('the boards pictures wait until the page is near', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  const picture = readFileSync(new URL('../src/app/home/board-picture.tsx', import.meta.url), 'utf8')
  assert.match(src, /\{near && !!latest\?\.images\.length && \(/)
  assert.match(picture, /\{near &&\s+shown\.layers\.map/)
  assert.match(src, /const near = useShownOnce\(box\)/)
})
