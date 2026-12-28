import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, setStage, settle, stage } from './fake-page.ts'

await setStage([], '/', /\/MobileSheet\.tsx$/)
let state: unknown = null
const put = (next: unknown) => void (state = next)
const back = () => {
  put(null)
  dispatchEvent(new Event('popstate'))
}
Object.defineProperty(globalThis, 'history', { value: { get state() { return state }, length: 2, pushState: put, replaceState: put, back, forward: () => undefined } })
const { flushSync } = await import('react-dom')
const { createElement, useEffect, useState } = await import('react')
const { useSheetBack } = await import('../src/shared-components/MobileSheet.tsx')

let at = 1_000
mock.method(performance, 'now', () => at)
const SPOT = { clientX: 360, clientY: 26 }
const ELSEWHERE = { clientX: 360, clientY: 126 }
const PRESS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']

const send = (type: string, spot: object, pointerType: string, detail = 1, pointerId = 1) => {
  let stopped = false
  const event = Object.assign(new Event(type, { cancelable: true }), spot, { detail: type.startsWith('pointer') ? 0 : detail, pointerType, pointerId, stopPropagation: () => void (stopped = true) })
  Object.defineProperty(event, 'timeStamp', { value: at })
  dispatchEvent(event)
  return !stopped
}
const press = (spot: object = SPOT, by = 'touch') => PRESS.map((type) => send(type, spot, by))
const near = (px: number) => ({ clientX: SPOT.clientX, clientY: SPOT.clientY + px })
const MOVES = {
  scroll: () => {
    send('pointerdown', SPOT, 'touch')
    at += 60
    send('pointercancel', near(12), 'touch')
  },
  swipe: () => {
    send('pointerdown', SPOT, 'touch')
    at += 60
    send('pointerup', near(90), 'touch')
  },
  'short swipe': () => {
    send('pointerdown', SPOT, 'touch')
    at += 60
    send('pointerup', near(24), 'touch')
  }
}
const slipped = (px: number) => PRESS.map((type) => send(type, type === 'pointerdown' ? SPOT : near(px), 'touch'))
const HEARD = PRESS.map(() => true)
const NOTHING = PRESS.map(() => false)

let backs = 0
let show: (up: boolean) => void = () => undefined
function Sheet() {
  useSheetBack(() => void (backs += 1))
  return null
}
function Page() {
  const [up, setUp] = useState(false)
  useEffect(() => void (show = (next) => flushSync(() => setUp(next))), [])
  return up ? createElement(Sheet) : null
}

beforeEach(async () => {
  at += 2_000
  stage.phone = true
  backs = 0
  await openPage('/', { '/': Page })
  show(true)
  await settle()
})
afterEach(async () => {
  leave()
  await settle()
})

for (const [what, next] of [['closed', false], ['opened', true]] as const) {
  const move = () => {
    if (next) show(false)
    at += 2_000
    assert.deepEqual(press(), HEARD)
    show(next)
  }

  for (const gap of [130, 240, 300, 360, 490])
    test(`a sheet ${what} by a tap: a second tap ${gap} ms later in the same place reaches nothing`, () => {
      move()
      at += gap
      assert.deepEqual(press(), NOTHING)
    })

  test(`a sheet ${what} by a tap: a tap somewhere else is heard at once, and so is a tap after half a second`, () => {
    move()
    at += 100
    assert.deepEqual(press(ELSEWHERE), HEARD)
    at += 2_000
    move()
    at += 500
    assert.deepEqual(press(), HEARD)
  })

  for (const [name, finger] of Object.entries(MOVES)) {
    test(`a sheet ${what} by a tap, then a ${name}: a tap in the same place is heard, and a second one after it too`, () => {
      move()
      at += 300
      finger()
      at += 300
      assert.deepEqual(press(), HEARD)
      at += 200
      assert.deepEqual(press(), HEARD)
    })

    test(`a sheet ${what} by a ${name}: a tap where it began is heard`, () => {
      if (next) show(false)
      at += 2_000
      finger()
      show(next)
      at += 200
      assert.deepEqual(press(), HEARD)
    })

    test(`a sheet ${what} by a ${name} while the next tap is down: the tap is heard`, () => {
      if (next) show(false)
      at += 2_000
      finger()
      at += 200
      const down = send('pointerdown', SPOT, 'touch')
      show(next)
      at += 60
      assert.deepEqual([down, ...PRESS.slice(1).map((type) => send(type, SPOT, 'touch'))], HEARD)
    })

    test(`a sheet ${what} by the tap after a ${name}: a second tap reaches nothing`, () => {
      if (next) show(false)
      at += 2_000
      finger()
      at += 200
      assert.deepEqual(press(), HEARD)
      show(next)
      at += 200
      assert.deepEqual(press(), NOTHING)
    })
  }

  for (const px of [4, 9, 14, 30])
    test(`a sheet ${what} by a tap that slips ${px} px: a second tap that slips as far reaches nothing, and neither does a third`, () => {
      if (next) show(false)
      at += 2_000
      assert.deepEqual(slipped(px), HEARD)
      show(next)
      at += 200
      assert.deepEqual(slipped(px), NOTHING)
      at += 200
      assert.deepEqual(slipped(px), NOTHING)
    })

  test(`a sheet ${what} by a tap: another finger that lets go far away changes nothing`, () => {
    move()
    at += 100
    send('pointerup', near(200), 'touch', 1, 2)
    send('pointercancel', near(200), 'touch', 1, 2)
    at += 100
    assert.deepEqual(press(), NOTHING)
  })

  test(`a sheet ${what} by a tap: a key is heard at once`, () => {
    move()
    at += 100
    assert.equal(send('click', SPOT, '', 0), true)
  })
}

test('a sheet that goes while the second tap is still down keeps the tap from what is under it', () => {
  press()
  at += 180
  assert.equal(send('pointerdown', SPOT, 'touch'), true)
  show(false)
  at += 60
  assert.equal(send('pointerup', SPOT, 'touch'), true)
  assert.deepEqual(['mousedown', 'mouseup', 'click'].map((type) => send(type, SPOT, 'touch')), [false, false, false])
})

test('a sheet that goes while a second tap that slips is still down keeps the tap from what is under it', () => {
  press()
  at += 180
  send('pointerdown', SPOT, 'touch')
  show(false)
  at += 60
  assert.deepEqual(['pointerup', 'mousedown', 'mouseup', 'click'].map((type) => send(type, near(14), 'touch')), [true, false, false, false])
})

test('a click that no finger made does not turn a swipe into a tap', () => {
  MOVES.swipe()
  send('click', SPOT, '', 0)
  show(false)
  at += 200
  assert.deepEqual(press(), HEARD)
})

for (const what of ['keydown', 'input'])
  test(`a ${what} between two taps in one place keeps both, also when it closes the sheet`, () => {
    press()
    at += 100
    dispatchEvent(new Event(what))
    show(false)
    at += 100
    assert.deepEqual(press(), HEARD)
    show(true)
    at += 200
    assert.deepEqual(press(), NOTHING)
  })

test('phone back between two taps in one place keeps both', () => {
  press()
  at += 100
  back()
  assert.equal(backs, 1)
  show(false)
  at += 200
  assert.deepEqual(press(), HEARD)
})

test('quick taps in one place are all heard while no sheet moves', () => {
  for (const _ of [1, 2, 3]) {
    assert.deepEqual(press(), HEARD)
    at += 200
  }
})

test('a mouse is never held back by a sheet', () => {
  press(SPOT, 'mouse')
  show(false)
  at += 200
  assert.deepEqual(press(SPOT, 'mouse'), HEARD)
})

test('a sheet that opens on its own long after a double tap holds no later press', () => {
  press()
  at += 200
  press()
  at += 3_000
  show(false)
  assert.equal(send('click', SPOT, ''), true)
  assert.deepEqual(press(), HEARD)
})
