import assert from 'node:assert/strict'
import { test } from 'node:test'

import { RowPress } from '../src/infra/double-press.ts'

const X = 300
const Y = 200
const press = (rows: RowPress, at: number, x = X, y = Y) => {
  rows.down(x, y, at)
  return !rows.again(x, y, at + 60)
}

for (const gap of [40, 150, 300, 450]) {
  test(`a second press ${gap} ms after a row went does not take the next one`, () => {
    const rows = new RowPress()
    assert.equal(press(rows, 1_000), true)
    assert.equal(press(rows, 1_000 + gap), false)
  })
}

test('a press on the next row half a second later counts', () => {
  const rows = new RowPress()
  assert.equal(press(rows, 1_000), true)
  assert.equal(press(rows, 1_500), true)
  assert.equal(press(rows, 2_000), true)
})

test('tapping on in one place takes one row, however late the answer is', () => {
  const rows = new RowPress()
  assert.equal(press(rows, 1_000), true)
  rows.down(X, Y, 1_400)
  assert.equal(press(rows, 1_800), false)
  assert.equal(press(rows, 2_200), false)
  assert.equal(press(rows, 2_700), true)
})

test('a quick press on another row waits too, because the rows moved under it, and then it counts', () => {
  const rows = new RowPress()
  assert.equal(press(rows, 1_000), true)
  assert.equal(press(rows, 1_250, X, Y + 150), false)
  assert.equal(press(rows, 1_550, X, Y + 150), true)
})

test('a quick press after one that took no row counts', () => {
  const rows = new RowPress()
  rows.down(X, Y, 1_000)
  assert.equal(press(rows, 1_200), true)
})

test('two quick taps that a phone tells as one press take one row', () => {
  const rows = new RowPress()
  rows.down(X, Y, 1_000)
  rows.down(X, Y, 1_120)
  assert.equal(rows.again(X, Y, 1_180), false)
  assert.equal(press(rows, 1_300), false)
})

test('presses that come without a pointer, as from a screen reader, count half a second apart', () => {
  const rows = new RowPress()
  assert.equal(rows.again(X, Y, 1_000), false)
  assert.equal(rows.again(X, Y, 1_200), true)
  assert.equal(rows.again(X, Y, 1_800), false)
})
