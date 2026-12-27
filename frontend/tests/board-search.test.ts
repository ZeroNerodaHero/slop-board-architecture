import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

import type { BoardCards } from '../src/app/board/board-search.ts'
import type { ThreadCard } from '../src/contracts/model.ts'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  }
})
await import('./alias.ts')

const { cardHolds, cardOf, cleanFor, drawnOf, foundCards, isCut, lineOf, reach, tidy } = await import('../src/app/board/board-search.ts')
const { foundPieces } = await import('../src/utils/found-words.ts')

const card = (slug: string, more: Partial<ThreadCard> = {}): ThreadCard => ({
  slug, board: 'tech', subject: `thread ${slug}`, opNum: 1, createdAt: 1, bumpedAt: 1, replies: 0, images: 0, views: 0, sticky: false, sunk: false, excerpt: '', opText: '', thumb: null, ...more
})
const NOTHING: BoardCards = { all: [], cards: [], words: '', lines: new Map(), clean: () => true, waiting: false, loaded: 0, growing: false, broken: false, failure: null, retry: () => undefined, more: false, next: () => undefined }
const list = (all: ThreadCard[], cards: ThreadCard[], words: string): BoardCards => ({ ...NOTHING, all, cards, words })

test('every word has to be in the title or anywhere in the first post, in any order and either case', () => {
  const one = card('a', { subject: 'Green Apples', opText: `${'far '.repeat(300)}away PEARS` })
  assert.ok(cardHolds(one, 'pears green'))
  assert.ok(cardHolds(one, 'APPL ears'))
  assert.ok(!cardHolds(one, 'green plums'))
  assert.ok(cardHolds(card('b', { excerpt: '[bad](https://a.example)word', opText: '[bad](https://a.example)word' }), 'badword'), 'without the marks')
})

test('one more letter only takes threads away', () => {
  const cards = ['concat', 'a cat', 'scatter', 'dog', 'ca'].map((subject, i) => card(`${i}`, { subject }))
  let left = cards
  for (const words of ['c', 'ca', 'cat', 'catt']) {
    const now = cards.filter((one) => cardHolds(one, words))
    assert.ok(now.every((one) => left.includes(one)), words)
    left = now
  }
  assert.deepEqual(left.map((one) => one.subject), ['scatter'])
})

test('found words are marked where they are, also one letter in the middle of a word', () => {
  assert.deepEqual(foundPieces('a cat', 'a', true).filter((piece) => piece.found).length, 2)
  assert.deepEqual(foundPieces('a cat', 'a').filter((piece) => piece.found).length, 1)
})

test('a card shows the line with the word when its start does not have it', () => {
  const far = card('a', { subject: 'fruit', excerpt: 'some words', opText: `some words ${'more '.repeat(60)}then **pears** and the end` })
  assert.match(lineOf(far, 'pears', 'some words')!, /^\u2026.*then pears and the end$/)
  assert.equal(lineOf(far, 'fruit some', 'some words'), null)
  assert.match(lineOf(far, 'fruit pears', 'some words')!, /pears/)
  assert.equal(lineOf(far, 'nowhere', 'some words'), null)
})

test('only a first post that came live and was cut needs the server', () => {
  assert.ok(isCut(card('a', { opText: 'x'.repeat(280), cut: true })))
  assert.ok(!isCut(card('a', { opText: 'x'.repeat(280) })))
  assert.ok(isCut(card('a', { opText: undefined })))
  assert.ok(!isCut(card('a', { opText: 'x'.repeat(279) })))
  assert.ok(!isCut(card('a', { opText: 'x'.repeat(5000) })))
})

test('the drawn threads of the board stay in the page while a search hides them', () => {
  const all = Array.from({ length: 300 }, (_, i) => card(`${i}`))
  assert.deepEqual(drawnOf(list(all, all, ''), 100, 100).map((one) => one.hidden), Array(100).fill(false))
  const cards = all.filter((_, i) => i % 50 === 0)
  const drawn = drawnOf(list(all, cards, 'x'), 100, 100)
  assert.deepEqual(drawn.filter((one) => !one.hidden).map((one) => one.card), cards, 'the order of the board')
  assert.equal(drawn.length, 104)
  const most = drawnOf(list(all, all, 'x'), 100, 200)
  assert.equal(most.length, 200)
})

test('the first paint of a letter has what fits in the window and what was there, and the rest follows', () => {
  const all = Array.from({ length: 300 }, (_, i) => card(`${i}`, { subject: i % 2 === 0 ? 'cab' : 'can' }))
  const cards = all.filter((_, i) => i % 2 === 0)
  const first = drawnOf(list(all, cards, 'cab'), 100, 100, { most: 20, late: 'ca' }).filter((one) => !one.hidden)
  assert.deepEqual(first.map((one) => one.card), cards.slice(0, 50), 'none is built below the window')
  assert.deepEqual(first.map((one) => one.words), [...Array(20).fill('cab'), ...Array(30).fill('ca')])
  const then = drawnOf(list(all, cards, 'cab'), 100, 100).filter((one) => !one.hidden)
  assert.deepEqual(then.map((one) => one.card), cards.slice(0, 100))
  assert.ok(then.every((one) => one.words === 'cab'))
})

test('the first paint of a letter does not draw a line that the words before it had hidden', () => {
  const start = 'some plain words '.repeat(25)
  const all = [card('a', { opText: `${start}a rotten pear ${start}${start}and a peach` }), card('b', { opText: `${start}a pear and a peach` })]
  const clean = cleanFor({ words: ['rotten'] }, 'catalog', new Map())
  assert.deepEqual(all.map((one) => [clean(one, 'pea'), clean(one, 'peac')]), [[false, true], [true, true]])
  const first = drawnOf({ ...list(all, all, 'peac'), clean }, 100, 100, { most: 0, late: 'pea' })
  assert.deepEqual(first.map((one) => one.hidden), [true, false])
})

test('the list of an open thread is drawn past that thread', () => {
  const all = Array.from({ length: 300 }, (_, i) => card(`${i}`))
  assert.deepEqual([reach(all, ''), reach(all, 'gone'), reach(all, '10'), reach(all, '49'), reach(all, '50'), reach(all, '299')], [100, 100, 100, 100, 200, 400])
})

test('spaces around and between the words count once', () => {
  assert.equal(tidy('  green   apples '), 'green apples')
})

test('an answer for other words keeps no thread the words are not in, and the exact answer keeps its own', () => {
  const hits = ['deep', 'cut', 'rotten'].map((slug) => ({ board: 'tech', hue: 1, slug, subject: slug, archived: slug !== 'cut', archivedAt: 1, at: 1, line: null }))
  const cut = card('cut', { subject: 'live', opText: 'x '.repeat(140), cut: true })
  const [deep, , rotten] = hits.map(cardOf)
  const all = [card('open'), cut, deep, rotten, card('other')]
  const lines = new Map([['deep', 'far down'], ['rotten', null]])
  const slugs = (answered: string, words: string, earlier = false) =>
    foundCards({ all, words, keep: 'open', lines, clean: () => true, answer: { words: answered, threads: { items: hits, more: false } }, earlier }).map((one) => one.slug)
  assert.deepEqual(slugs('ro', 'rot'), ['open', 'rotten'], 'a shorter answer')
  assert.deepEqual(slugs('rott', 'rot'), ['open', 'rotten'], 'a longer answer')
  assert.deepEqual(slugs('rot', 'rot', true), ['open', 'rotten'], 'an answer that stands in for the next one')
  assert.deepEqual(slugs('rot', 'rot'), ['open', 'cut', 'deep', 'rotten'], 'the exact answer')
})
