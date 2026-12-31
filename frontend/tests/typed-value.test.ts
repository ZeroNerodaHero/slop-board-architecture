import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Turn } from '../src/infra/in-turn.ts'
import { alikeWords, changedOf, held, landed, left, missed, outdated, sending, shownOf, typedOn, untouched } from '../src/infra/typed-value.ts'

const events = new EventTarget()
Object.assign(globalThis, { addEventListener: events.addEventListener.bind(events) })
const leave = () => events.dispatchEvent(new Event('pagehide'))
const { inTurn } = await import('../src/infra/in-turn.ts')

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

const page = () => {
  const sent: string[] = []
  const lets = new Map<string, (lost?: boolean) => void>()
  const go = (name: string) => async (_: boolean, { cut, broke, leaving }: Turn<string>) => {
    leaving?.cut()
    sent.push(leaving ? `${[...leaving.before, name].join('+')} at the end` : name)
    await new Promise<void>((next) => {
      const cuts = () => (sent.push(`${name} cut`), next())
      cut.addEventListener('abort', cuts)
      lets.set(name, (lost = false) => (cut.removeEventListener('abort', cuts), (lost ? broke : undefined)?.(), next()))
    })
  }
  const ask = (key: string, name: string, by?: unknown, each = false) => void inTurn(key, go(name), each, { by, holds: () => name })
  const ends = async (name: string, lost = false) => {
    lets.get(name)!(lost)
    await new Promise((next) => setImmediate(next))
  }
  return { sent, ask, ends }
}

test('every sending of a press has the number and the sight of that press', async () => {
  const turns: [string, Turn<string>][] = []
  const lets: (() => void)[] = []
  let sight = 5
  const ask = (name: string) =>
    void inTurn(
      'numbers',
      async (_, turn: Turn<string>) => {
        turns.push([name, turn])
        await new Promise<void>((next) => {
          turn.cut.addEventListener('abort', () => next())
          lets.push(next)
        })
      },
      false,
      { by: name, holds: () => name, seen: () => sight }
    )
  ask('a')
  sight = 6
  ask('b')
  sight = 7
  ask('c')
  sight = 8
  lets.shift()!()
  await new Promise((next) => setImmediate(next))
  leave()
  const [first, second, end] = turns.map(([name, { pressed, late, leaving }]) => ({ name, ...pressed, late, before: leaving?.before, older: leaving?.pressed }))
  const n = first!.n
  assert.deepEqual(first, { name: 'a', n, seen: 5, after: [], late: false, before: undefined, older: undefined })
  assert.deepEqual(second, { name: 'b', n: n + 1, seen: 6, after: [], late: true, before: undefined, older: undefined })
  assert.deepEqual(end, { name: 'c', n: n + 2, seen: 7, after: [], late: true, before: ['b'], older: [{ n: n + 1, seen: 6, after: [] }] })
  lets.forEach((go) => go())
  await new Promise((next) => setImmediate(next))
})

test('a press whose request broke off goes once more under its own number, as a late one', async () => {
  const turns: Turn<string>[] = []
  const ask = (name: string, seen: number) =>
    inTurn(
      'broken numbers',
      async (_, turn: Turn<string>) => {
        turns.push(turn)
        await new Promise((next) => setImmediate(next))
        if (!turn.leaving) turn.broke?.()
      },
      false,
      { by: name, holds: () => name, seen: () => seen }
    )
  const line = ask('a', 5)
  void ask('b', 6)
  await line
  const n = turns[0]!.pressed.n
  assert.deepEqual(
    turns.map(({ pressed, late, leaving }) => [pressed.n, pressed.seen, late, leaving?.pressed.map((one) => [one.n, one.seen])]),
    [
      [n, 5, false, undefined],
      [n + 1, 6, true, [[n, 5]]]
    ]
  )
})

test('a page that goes away sends the last press once more, with all that has no answer', async () => {
  const { sent, ask, ends } = page()
  ask('leaves', 'a')
  leave()
  assert.deepEqual(sent, ['a', 'a cut', 'a at the end'])
  await ends('a')

  sent.length = 0
  for (const [name, by] of [['a', 1], ['b', 1], ['c', 2]] as const) ask('leaves', name, by)
  leave()
  assert.deepEqual(sent, ['a', 'a cut', 'a+b+c at the end'])
  await ends('c')

  sent.length = 0
  leave()
  assert.deepEqual(sent, [], 'nothing is sent again once it was answered')
})

test('a press whose request broke off is sent once more at once, holding all that wait, and not again when the page goes', async () => {
  const { sent, ask, ends } = page()
  for (const [name, by] of [['a', 1], ['b', 1], ['c', 2]] as const) ask('breaks', name, by)
  await ends('a', true)
  assert.deepEqual(sent, ['a', 'a+b+c at the end'])
  leave()
  await ends('c')
  leave()
  assert.equal(sent.length, 2)
})

test('a press that broke off twice is never sent again, neither when the page goes nor by a later press', async () => {
  const { sent, ask, ends } = page()
  ask('twice broken', 'a')
  await ends('a', true)
  await ends('a', true)
  leave()
  assert.deepEqual(sent, ['a', 'a at the end'])
  sent.length = 0
  ask('twice broken', 'b')
  leave()
  assert.deepEqual(sent, ['b', 'b cut', 'b at the end'])
  await ends('b')
})

test('a press that broke off twice is not told yet while a newer one is out, so that one holds it too when the page goes', async () => {
  const { sent, ask, ends } = page()
  ask('untold', 'a', 1)
  ask('untold', 'b', 2)
  await ends('a', true)
  ask('untold', 'c', 3)
  await ends('b', true)
  assert.equal(sent.at(-1), 'c')
  leave()
  assert.deepEqual(sent, ['a', 'a+b at the end', 'c', 'c cut', 'a+b+c at the end'])
  await ends('c')
})

test('a press made while a broken one is sent once more holds it too when the page goes', async () => {
  const { sent, ask, ends } = page()
  ask('newer', 'a')
  await ends('a', true)
  ask('newer', 'b')
  leave()
  assert.deepEqual(sent, ['a', 'a at the end', 'a cut', 'a+b at the end'])
  await ends('b')
})

test('in a line where each counts only the broken one is sent once more, and the next waits for it', async () => {
  const { sent, ask, ends } = page()
  for (const name of ['a', 'b', 'c']) ask('each breaks', name, undefined, true)
  await ends('a', true)
  assert.deepEqual(sent, ['a', 'a at the end'])
  await ends('a', true)
  assert.deepEqual(sent, ['a', 'a at the end', 'b'])
  leave()
  assert.deepEqual(sent.slice(3), ['b cut', 'b at the end', 'c at the end'])
  await ends('b')
  await ends('c')
})

test('a page that goes away twice before the answer sends the last press once, and a newer one after it', async () => {
  const { sent, ask, ends } = page()
  ask('twice', 'a')
  ask('twice', 'b')
  leave()
  leave()
  await new Promise((next) => setImmediate(next))
  leave()
  assert.deepEqual(sent, ['a', 'a cut', 'a+b at the end'])
  ask('twice', 'c')
  leave()
  assert.equal(sent.at(-1)!.endsWith('c at the end'), true)
  leave()
  assert.equal(sent.filter((one) => one.endsWith('c at the end')).length, 1)
  await ends('c')
  await ends('b')
  sent.length = 0
  leave()
  assert.deepEqual(sent, [])
})

test('in a line where each counts all are sent at the end, and one asked for afterwards waits for them', async () => {
  const { sent, ask, ends } = page()
  for (const name of ['a', 'b', 'c']) ask('all', name, undefined, true)
  leave()
  assert.deepEqual(sent, ['a', 'a cut', 'a at the end', 'b at the end', 'c at the end'])
  ask('all', 'd', undefined, true)
  await ends('a')
  await ends('b')
  assert.equal(sent.includes('d'), false)
  await ends('c')
  assert.equal(sent.at(-1), 'd')
  await ends('d')
})

test('what broke off as the page went is not sent when it came back and goes again, and no save of a line where each counts is cut', async () => {
  const { sent, ask, ends } = page()
  ask('back', 'a')
  leave()
  await ends('a', true)
  sent.length = 0
  leave()
  assert.deepEqual(sent, [])

  ask('back all', 'b', undefined, true)
  leave()
  ask('back all', 'c', undefined, true)
  sent.length = 0
  leave()
  assert.deepEqual(sent, ['c at the end'])
  await ends('b')
  await ends('c')
})
