import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { allowedCards, latestOf } = await import('../src/app/home/board-latest.ts')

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
  assert.equal(latestOf([card(1, 10, { thumb: '/old.png' }), card(2, 20, { thumb: '/new.png' }), card(3, 30)])?.image, '/new.png')
  assert.equal(latestOf([card(3, 30)])?.image, null)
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
    assert.equal(latestOf(cards)?.image, '/hidden.png')
    const latest = latestOf(allowedCards(cards, filters))
    assert.equal(latest?.thread.opNum, 1)
    assert.equal(latest?.words, 'thread 1')
    assert.equal(latest?.image, '/old.png')
    assert.equal(latestOf(allowedCards(cards.slice(1), filters)), null)
    assert.deepEqual(allowedCards(cards, { words: [] }), cards)
  }
})

test('the phone boards wait for the filters, and hidden threads are not a failed load', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(src, /ready \? latestOf\(allowedCards\(cards, filters\), broken\) : null/)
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
  assert.match(src, /<LeadThumb src=\{latest\.image\} [^>]*mark=\{null\} still \/>/)
  assert.match(src, /const still = useReducedMotion\(\)/)
  assert.match(src, /mark="sm" still=\{still\} \/>/)
})

test('the chosen board is kept for the way back', async () => {
  const { keepBoard, keptBoard } = await import('../src/app/home/kept-board.ts')
  assert.equal(keptBoard(), '')
  keepBoard('music')
  assert.equal(keptBoard(), 'music')
})

test('a picture that fails gives way to the next one of that board, then to none', () => {
  const cards = [card(1, 10, { thumb: '/a.png' }), card(2, 20, { thumb: '/b.png' }), card(3, 30, { thumb: '/c.png' })]
  assert.equal(latestOf(cards, new Set(['/c.png']))?.image, '/b.png')
  assert.equal(latestOf(cards, new Set(['/c.png', '/b.png']))?.image, '/a.png')
  const none = latestOf(cards, new Set(['/a.png', '/b.png', '/c.png']))
  assert.equal(none?.image, null)
  assert.equal(none?.thread.opNum, 3)
})

test('the strip stays on screen, and only a real failure offers another try', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.match(src, /"sticky bottom-/)
  assert.match(src, /\{failed \? \([\s\S]*threads did not load[\s\S]*id="home-boards-retry"[\s\S]*\) : \(/)
  assert.match(src, /'no threads to show' : 'no threads yet'/)
})

test('the boards pictures wait until the page is near', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.equal(src.match(/<LeadThumb |<img /g)?.length, 3)
  assert.equal(src.match(/\{near && [^\n]*(?:\n[^\n]*){0,2}?(?:<LeadThumb |<img )/g)?.length, 3)
  assert.match(src, /const near = useShownOnce\(box\)/)
})
