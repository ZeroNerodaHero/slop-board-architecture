import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { latestOf } = await import('../src/app/home/board-latest.ts')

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

test('a tap on a tile only peeks, and the strip is what opens the board', () => {
  const src = readFileSync(new URL('../src/app/home/phone-boards.tsx', import.meta.url), 'utf8')
  assert.equal(src.match(/<Link /g)?.length, 1)
  assert.match(src, /<Link id="home-boards-open" to=\{`\/board\/\$\{board\.slug\}`\}/)
  for (const [, name] of src.matchAll(/<GeneratedAvatar name=\{([^}]+\})/g)) assert.equal(name, '`no.${thread.opNum}')
})
