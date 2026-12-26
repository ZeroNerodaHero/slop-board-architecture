import assert from 'node:assert/strict'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([], '/')

const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { ThreadCards } = await import('../src/app/search/ThreadCards.tsx')

const thread = (i: number, more: object = {}) => ({ board: 'tech', hue: 10, slug: `t${i}`, subject: `apple ${i}`, archived: false, at: 1, line: null, text: 'the first words', thumb: `/api/chat-images/${i}`, video: false, no: 40 + i, ...more })
const draw = (threads: ReturnType<typeof thread>[], more: object = {}) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ThreadCards, { name: 'threads', title: 'threads', threads, words: 'apple', ...more })))
const sizes = (count: number, more: object = {}) =>
  [...draw(Array.from({ length: count }, (_, i) => thread(i)), more).matchAll(/data-card="(\w+)"/g)].map((card) => card[1]).join(' ')
const plain = (html: string) => html.replace(/<[^>]+>/g, '')
const line = (html: string) => plain(/data-line=""[^>]*>(.*?)<time/.exec(html)?.[1] ?? '')

test('one thread is a tall card, and an even list ends in a wide one', () => {
  assert.equal(sizes(0), '')
  assert.equal(sizes(1), 'lone')
  assert.equal(sizes(2), 'wide wide')
  assert.equal(sizes(3), 'wide half half')
  assert.equal(sizes(4), 'wide half half wide')
  assert.equal(sizes(5), 'wide half half mini mini')
  assert.equal(sizes(6), 'wide half half mini mini wide')
})

test('while more threads are to come no card has a size that the next ones change', () => {
  for (const count of [1, 2, 19, 20]) {
    const before = sizes(count, { growing: true }).split(' ')
    assert.equal(before.length % 2, 1)
    assert.deepEqual(sizes(45).split(' ').slice(0, before.length), before)
  }
})

test('a thread with a picture shows it lazily, a thread without one shows its text', () => {
  const pictured = draw([thread(1, { video: true })])
  assert.match(pictured, /<img[^>]*src="\/api\/chat-images\/1"[^>]*loading="lazy"/)
  assert.match(pictured, /data-play-mark/)
  assert.doesNotMatch(pictured, /data-quote/)
  const quote = draw([thread(1, { thumb: null })])
  assert.doesNotMatch(quote, /<img/)
  assert.match(quote, /data-quote/)
  assert.equal(plain(quote).match(/the first words/g)?.length, 1)
  assert.match(draw([thread(1, { thumb: null, text: null })]), /data-quote.*apple/)
})

test('a small card starts its line near a word that is only in the text', () => {
  const found = thread(1, { subject: 'a title', line: 'some long words that stand before the apple' })
  const html = draw([thread(0), found, thread(2)])
  assert.match(plain(html), /\u2026the apple/)
  assert.match(html, /<mark[^>]*><span[^>]*>?apple|<mark[^>]*>apple/)
})

test('a board name, an archive mark and a number for a missing title', () => {
  assert.match(line(draw([thread(1)])), /^>?\/tech\/the first words/)
  assert.doesNotMatch(plain(draw([thread(1)], { bare: true })), /\/tech\//)
  assert.match(plain(draw([thread(1, { archived: true })])), /archive$/)
  assert.match(plain(draw([thread(1, { subject: '' })])), /no\.41/)
})
