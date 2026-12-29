import assert from 'node:assert/strict'
import { test } from 'node:test'

import { inTurn } from '../src/infra/in-turn.ts'
import { alikeWords, changedOf, held, landed, left, missed, outdated, sending, shownOf, typedOn, untouched } from '../src/infra/typed-value.ts'

const type = (from: ReturnType<typeof untouched<string>>, stored: string, words: string) => typedOn(from, stored, words, alikeWords)
const inHand = () => held(untouched('old'))

test('an untouched field follows what is stored', () => {
  assert.equal(shownOf(untouched('old'), 'new'), 'new')
  assert.equal(changedOf(untouched('old'), 'new', alikeWords), false)
})

test('typed words stay over any news, and are still to be saved', () => {
  const typed = type(inHand(), 'old', 'mine')
  assert.equal(shownOf(typed, 'theirs'), 'mine')
  assert.equal(changedOf(typed, 'theirs', alikeWords), true)
})

test('an answer leaves the words in hand as they are, a space at the end too', () => {
  const after = landed(type(inHand(), 'old', 'two '), 'two ', alikeWords)
  assert.equal(shownOf(after, 'two'), 'two ')
  assert.equal(changedOf(after, 'two', alikeWords), false)
  assert.equal(shownOf(left(after, alikeWords), 'two'), 'two')
})

test('words newer than the ones sent are changed after the answer', () => {
  const after = landed(type(inHand(), 'old', 'two more'), 'two', alikeWords)
  assert.equal(changedOf(after, 'two', alikeWords), true)
  assert.equal(shownOf(left(after, alikeWords), 'two'), 'two more')
})

test('typed back to the old words after an answer is a change', () => {
  assert.equal(changedOf(landed(type(inHand(), 'old', 'old'), 'two', alikeWords), 'two', alikeWords), true)
})

test('a refusal changes nothing, a lost answer makes even the old words worth sending', () => {
  const back = type(inHand(), 'old', 'old')
  assert.equal(changedOf(missed(back, true, alikeWords), 'old', alikeWords), false)
  assert.equal(changedOf(missed(back, false, alikeWords), 'old', alikeWords), true)
  assert.equal(changedOf(landed(missed(back, false, alikeWords), 'old', alikeWords), 'old', alikeWords), false)
})

test('the old words put back while a save is out are a change, also after the field is left', () => {
  const back = left(type(sending(type(inHand(), 'old', 'two'), 'two'), 'old', 'old'), alikeWords)
  assert.equal(shownOf(back, 'two'), 'old')
  assert.equal(changedOf(back, 'old', alikeWords), true)
  const after = landed(back, 'two', alikeWords)
  assert.equal(shownOf(after, 'two'), 'old')
  assert.equal(changedOf(after, 'two', alikeWords), true)
})

test('unchanged words that somebody else replaced are outdated, typed ones never', () => {
  assert.equal(outdated(type(inHand(), 'old', 'old'), 'theirs', alikeWords), true)
  assert.equal(outdated(type(inHand(), 'old', 'mine'), 'theirs', alikeWords), false)
  assert.equal(outdated(untouched('old'), 'theirs', alikeWords), false)
})

const line = () => {
  const ran: string[] = []
  const lets: (() => void)[] = []
  const go = (name: string) => async (waited: boolean) => {
    ran.push(waited ? `${name} waited` : name)
    await new Promise<void>((next) => lets.push(next))
  }
  const answer = async () => {
    lets.shift()?.()
    await new Promise((next) => setImmediate(next))
  }
  return { ran, go, answer }
}

test('one is out at a time and only the last one asked for follows', async () => {
  const { ran, go, answer } = line()
  void inTurn('last', go('a'))
  void inTurn('last', go('b'))
  void inTurn('last', go('c'))
  void inTurn('beside', go('x'))
  assert.deepEqual(ran, ['a', 'x'])
  await answer()
  assert.deepEqual(ran, ['a', 'x', 'c waited'])
  await answer()
  await answer()
  void inTurn('last', go('d'))
  assert.deepEqual(ran, ['a', 'x', 'c waited', 'd'])
  await answer()
})

test('one asked for by another takes nobody\'s place, and all go in the order they were asked for', async () => {
  const { ran, go, answer } = line()
  for (const [name, by] of [['a', 1], ['b', 1], ['c', 2], ['d', 2], ['e', 3], ['f', 2]] as const) void inTurn('forms', go(name), false, { by })
  for (let i = 0; i < 4; i += 1) await answer()
  assert.deepEqual(ran, ['a', 'b waited', 'e waited', 'f waited'])
})

test('in a line where each counts none is dropped', async () => {
  const { ran, go, answer } = line()
  for (const name of ['a', 'b', 'c']) void inTurn('each', go(name), true)
  for (let i = 0; i < 3; i += 1) await answer()
  assert.deepEqual(ran, ['a', 'b waited', 'c waited'])
})

test('a line is free again after one that broke', async () => {
  await assert.rejects(inTurn('broke', () => Promise.reject(new Error('broke'))))
  let ran = false
  await inTurn('broke', async () => void (ran = true))
  assert.equal(ran, true)
})
