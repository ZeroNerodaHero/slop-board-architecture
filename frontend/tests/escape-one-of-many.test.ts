import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([], '/')

const { installOneEscape } = await import('../src/infra/window-escape.ts')

class Modal extends EventTarget {
  open = true
  asked = 0
  constructor(refuses = false) {
    super()
    this.addEventListener('cancel', (e) => {
      this.asked += 1
      if (refuses) e.preventDefault()
    })
  }
  contains(other: unknown): boolean {
    return other === this
  }
  close() {
    this.open = false
  }
}

let modals: Modal[] = []
let drawnOnTop: Modal | null = null
Object.assign(document, {
  querySelectorAll: () => modals.filter((modal) => modal.open),
  elementFromPoint: () => (drawnOnTop?.open ? { closest: () => drawnOnTop } : null)
})
const focusOn = (on: unknown) => Object.assign(document, { activeElement: on })
const press = (more: object = {}, target: object | null = null) => {
  const e = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape', ...more })
  Object.defineProperty(e, 'target', { value: target })
  dispatchEvent(e)
  return e.defaultPrevented
}
const after = () => {
  mock.timers.tick(50)
  return modals.map((modal) => modal.open)
}

installOneEscape()
addEventListener('keydown', () => undefined)

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] })
  modals = [new Modal(), new Modal(), new Modal()]
  drawnOnTop = null
  focusOn(modals[2])
})

afterEach(() => mock.timers.reset())

test('three notices that came by themselves close one at a time', () => {
  assert.deepEqual([press(), after()], [true, [true, true, false]])
  focusOn(modals[1])
  assert.deepEqual([press(), after()], [true, [true, false, false]])
  focusOn(modals[0])
  assert.deepEqual([press(), after()], [false, [true, false, false]])
  assert.deepEqual(modals.map((modal) => modal.asked), [0, 1, 1])
})

test('with the focus nowhere the one drawn on top closes, wherever it is in the page', () => {
  focusOn(null)
  drawnOnTop = modals[1]!
  assert.deepEqual([press(), after()], [true, [true, false, true]])
})

test('a front window that refuses stays, and nothing under it is asked', () => {
  modals = [new Modal(), new Modal(true)]
  focusOn(modals[1])
  for (const asked of [1, 2]) {
    assert.deepEqual([press(), after()], [true, [true, true]])
    assert.deepEqual(modals.map((modal) => modal.asked), [0, asked])
  }
})

test('a composed word and another key are left alone', () => {
  for (const more of [{ isComposing: true }, { keyCode: 229 }, { key: 'Enter' }]) assert.equal(press(more), false)
  assert.deepEqual(after(), [true, true, true])
})

test('escape in a search with words is left to the browser, which empties it', () => {
  assert.deepEqual([press({}, { type: 'search', value: 'ann' }), after()], [false, [true, true, true]])
  assert.deepEqual([press({}, { type: 'search', value: '' }), after()], [true, [true, true, false]])
})

test('a menu opened later than the windows hears the key first', () => {
  const menu = (e: Event) => e.preventDefault()
  addEventListener('keydown', menu)
  assert.deepEqual([press(), after()], [true, [true, true, true]])
  removeEventListener('keydown', menu)
  assert.deepEqual([press(), after()], [true, [true, true, false]])
})

test('an escape that is held down closes one', () => {
  press()
  after()
  focusOn(modals[1])
  for (let n = 0; n < 5; n += 1) assert.equal(press({ repeat: true }), true)
  assert.deepEqual(after(), [true, true, false])
})

test('nothing listens for longer than the key, also when somebody stops it on the way', () => {
  const { addEventListener: add, removeEventListener: remove } = window
  const added = new Set<unknown>()
  let adds = 0
  window.addEventListener = (type: string, fn: EventListener) => {
    adds += 1
    added.add(fn)
    add(type, fn)
  }
  window.removeEventListener = (type: string, fn: EventListener) => {
    added.delete(fn)
    remove(type, fn)
  }
  for (let n = 1; n <= 3; n += 1) {
    press()
    after()
    assert.deepEqual([adds, added.size], [n, 0])
  }
  const stop = (e: Event) => e.stopImmediatePropagation()
  add('keydown', stop, { capture: true })
  press()
  after()
  remove('keydown', stop, { capture: true })
  Object.assign(window, { addEventListener: add, removeEventListener: remove })
  assert.deepEqual([adds, added.size], [4, 0])
})
