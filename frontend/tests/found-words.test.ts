import assert from 'node:assert/strict'
import { test } from 'node:test'

import { enoughToSearch, foundLine, foundPieces, holdsWords, namedBoard } from '../src/utils/found-words.ts'

const marked = (text: string, query: string) =>
  foundPieces(text, query)
    .map((piece) => (piece.found ? `[${piece.text}]` : piece.text))
    .join('')

test('every found word is marked, whatever its case', () => {
  assert.equal(marked('Cats and cat food', 'cat FOOD'), '[Cat]s and [cat] [food]')
  assert.equal(marked('concatenate', 'cat'), 'con[cat]enate')
  assert.equal(marked('nothing here', 'cat'), 'nothing here')
  assert.equal(marked('', 'cat'), '')
  assert.equal(marked('text', ''), 'text')
})

test('one or two letters only count at the start of a word, as on the server', () => {
  assert.equal(marked('the cheese he ate', 'he'), 'the cheese [he] ate')
  assert.equal(marked('hehe', 'he'), '[he]he')
  assert.equal(marked('/tech/ _tea', 'te'), '/[te]ch/ _[te]a')
})

test('signs are letters, not patterns', () => {
  assert.equal(marked('a.c abc 50% (x)', 'a.c'), '[a.c] abc 50% (x)')
  assert.equal(marked('100%_[a-b]\\', '100%_[a-b]\\'), '[100%_[a-b]\\]')
  assert.equal(marked('c++ and c', 'c++'), '[c++] and c')
})

test('the longer word wins where two start together', () => {
  assert.equal(marked('category', 'cat category'), '[category]')
})

test('a search starts at a word of two letters', () => {
  for (const query of ['', ' ', 'a', 'a b', '\u{1f600}']) assert.equal(enoughToSearch(query), false, query)
  for (const query of ['ab', ' a bc ', '\u65e5\u672c']) assert.equal(enoughToSearch(query), true, query)
})

test('a text holds a search when every word is in it, in any order and case', () => {
  assert.equal(holdsWords('Cats and cat food', 'FOOD cat'), true)
  assert.equal(holdsWords('cats and dogs', 'cat food'), false)
  assert.equal(holdsWords('the cheese', 'he'), false)
  assert.equal(holdsWords('the cheese he ate', 'he'), true)
  assert.equal(holdsWords('50% off', '% off'), true)
  assert.equal(holdsWords('text', ' '), false)
})

test('the line starts near the found word', () => {
  assert.equal(foundLine('a needle here', 'needle'), 'a needle here')
  const line = foundLine(`${'some words '.repeat(40)}Needle ${'more '.repeat(100)}`, 'needle')
  assert.match(line, /^\u2026(some |words )+Needle .*\u2026$/)
  assert.ok(line.indexOf('Needle') < 40, line)
  assert.ok([...line].length <= 202, line)
  assert.equal(foundLine('\u{1f600}'.repeat(300), '\u{1f600}\u{1f600}'), `${'\u{1f600}'.repeat(200)}\u2026`)
})

test('a board between slashes and a space is that board, and the other words stay', () => {
  const named = (typed: string) => {
    const hit = namedBoard(typed, (slug) => slug === 'tech' || slug === 'ai')
    return hit && `${hit.slug}|${hit.rest}`
  }
  assert.equal(named('/tech/ '), 'tech|')
  assert.equal(named('/Tech/ debian'), 'tech|debian')
  assert.equal(named('debian /tech/ '), 'tech|debian ')
  assert.equal(named('old /tech/ laptop'), 'tech|old laptop')
  assert.equal(named('/nope/ /ai/ x'), 'ai|/nope/ x')
  for (const typed of ['/tech/', '/tech', 'tech ', '/nope/ ', 'a/tech/ ', '//tech// ', '']) assert.equal(named(typed), null, typed)
})
