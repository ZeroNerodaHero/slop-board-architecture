import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'

class Part {
  isConnected = true
  readonly marks: string[]
  readonly up: Part | null
  constructor(marks: string[], up: Part | null = null) {
    this.marks = marks
    this.up = up
  }
  matches(what: string): boolean {
    return what.split(', ').some((one) => this.marks.includes(one))
  }
  closest(what: string): Part | null {
    return this.matches(what) ? this : (this.up?.closest(what) ?? null)
  }
}
class Dialog extends Part {
  open = true
  constructor(up: Part | null = null) {
    super(['dialog'], up)
  }
}
Object.assign(globalThis, { window: globalThis, Element: Part })
const heard = new EventTarget()
Object.assign(globalThis, { addEventListener: heard.addEventListener.bind(heard), dispatchEvent: heard.dispatchEvent.bind(heard) })
await import('./alias.ts')
await import('../src/infra/double-press.ts')
const { openProfilePopup } = await import('../src/infra/atoms/profile-popup-atoms.ts')

let at = 1_000
mock.method(performance, 'now', () => at)
beforeEach(() => void (at += 5_000))

const SPOT = { clientX: 955, clientY: 700 }
const FAR = { clientX: 1_100, clientY: 700 }
const PRESS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']
const send = (type: string, target: Part, spot: object, pointerType: string, detail: number) => {
  let stopped = false
  const event = Object.assign(new Event(type, { cancelable: true }), spot, { detail, pointerType, pointerId: 1, stopPropagation: () => void (stopped = true) })
  Object.defineProperty(event, 'timeStamp', { value: at })
  Object.defineProperty(event, 'target', { value: target })
  heard.dispatchEvent(event)
  return !stopped
}
const press = (target: Part, spot: object = SPOT, pointerType = 'mouse') => {
  const all = PRESS.map((type) => send(type, target, spot, pointerType, type.startsWith('pointer') ? 0 : 1))
  assert.equal(new Set(all).size, 1, 'half a press was heard')
  return all[0]
}
const buttonIn = (dialog: Part) => new Part(['button'], dialog)

const GONE: [string, () => { button: Part; close: () => void }][] = [
  ['closed', () => {
    const above = new Dialog()
    return { button: buttonIn(above), close: () => void (above.open = false) }
  }],
  ['taken off the page', () => {
    const above = new Dialog()
    return { button: buttonIn(above), close: () => void (above.isConnected = false) }
  }],
  ['pressed on its own dark area', () => {
    const above = new Dialog()
    return { button: above, close: () => void (above.open = false) }
  }],
  ['a notice beside the typing, taken off the page', () => {
    const room = new Part(['[data-notice-room]'])
    return { button: room, close: () => void (room.isConnected = false) }
  }],
  ['a window of the about editor, taken off the page', () => {
    const layer = new Part(['[data-modal-layer]'])
    return { button: buttonIn(layer), close: () => void (layer.isConnected = false) }
  }]
]
const SHADES: [string, () => Part][] = [
  ['a dialog', () => new Dialog()],
  ['a notice', () => new Part(['[data-notice-room]'])],
  ['a marked dark area', () => new Part(['[data-window-shade]'])]
]

for (const [how, make] of GONE)
  for (const [what, shade] of SHADES)
    test(`the window above ${how}: a second press on the dark area of ${what} is not heard, a later one is`, () => {
      for (const pointer of ['mouse', 'touch', 'pen'])
        for (const gap of [30, 150, 400, 490]) {
          const { button, close } = make()
          const under = shade()
          assert.equal(press(button, SPOT, pointer), true)
          close()
          at += gap
          assert.equal(press(under, SPOT, pointer), false, `${pointer}, ${gap} ms`)
          at += 500
          assert.equal(press(under, SPOT, pointer), true, `${pointer}, half a second after`)
          at += 2_000
        }
    })

const closed = () => {
  const [, make] = GONE[0]!
  const { button, close } = make()
  assert.equal(press(button), true)
  close()
}

test('a third press of the same burst is not heard either', () => {
  closed()
  const under = new Dialog()
  for (let n = 0; n < 2; n++) {
    at += 200
    assert.equal(press(under), false)
  }
})

test('two windows close one after the other in one place, the third stays', () => {
  const first = new Dialog()
  const second = new Dialog()
  assert.equal(press(buttonIn(first)), true)
  at += 200
  assert.equal(press(buttonIn(second)), true)
  second.open = false
  at += 200
  assert.equal(press(new Dialog()), false)
})

test('half a second after the first press the dark area answers', () => {
  closed()
  at += 500
  assert.equal(press(new Dialog()), true)
})

test('a quick press in another place answers', () => {
  closed()
  at += 100
  assert.equal(press(new Dialog(), FAR), true)
})

test('a quick press on something in the window under it answers', () => {
  closed()
  at += 100
  assert.equal(press(buttonIn(new Dialog())), true)
})

test('two quick presses with no window closed between them answer', () => {
  const under = new Dialog()
  assert.equal(press(under), true)
  at += 100
  assert.equal(press(under), true)
  at += 2_000
  assert.equal(press(new Part(['button'])), true)
  at += 100
  assert.equal(press(under), true)
})

test('a window closed by a key: the press after it answers', () => {
  const above = new Dialog()
  assert.equal(press(buttonIn(above)), true)
  at += 100
  heard.dispatchEvent(new Event('keydown'))
  above.open = false
  at += 100
  assert.equal(press(new Dialog()), true)
})

test('a click made by a key is heard after a press that was not', () => {
  closed()
  at += 100
  const under = new Dialog()
  assert.equal(press(under), false)
  assert.equal(send('click', under, { clientX: 0, clientY: 0 }, '', 0), true)
})

const okOf = (notice: Part) => new Part(['[data-ok]', 'button'], notice)
const key = (target: Part, repeat = false, name = 'Enter') => {
  let stopped = false
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key: name, repeat, stopPropagation: () => void (stopped = true) })
  Object.defineProperty(event, 'timeStamp', { value: at })
  Object.defineProperty(event, 'target', { value: target })
  heard.dispatchEvent(event)
  assert.equal(event.defaultPrevented, stopped)
  return !stopped
}

const crossOf = (notice: Part) => new Part(['svg'], new Part(['[data-notice-x]', 'button'], notice))
const BY = [['a click', press], ['enter', (one: Part) => key(one)], ['space', (one: Part) => key(one, false, ' ')]] as const

for (const [by, pushes] of BY)
  for (const [way, first, then] of [['the × and then the ×', crossOf, crossOf], ['the × and then ok', crossOf, okOf], ['ok and then the ×', okOf, crossOf]] as const)
    test(`${by} on ${way} of the notice under it, in one place: heard only half a second later`, () => {
      for (const gap of [10, 125, 410, 490]) {
        const above = new Dialog()
        const under = new Dialog()
        assert.equal(pushes(first(above)), true)
        above.open = false
        at += gap
        assert.equal(pushes(then(under)), false, `${gap} ms`)
        at += 500
        assert.equal(pushes(then(under)), true, 'half a second after')
        at += 2_000
      }
    })

test('the × of a notice: a quick click in another place, on the × of a window, or after another key is heard', () => {
  const shut = (push: (one: Part) => boolean) => {
    const notice = new Dialog()
    assert.equal(push(crossOf(notice)), true)
    notice.open = false
    at += 100
  }
  shut(press)
  assert.equal(press(crossOf(new Dialog()), FAR), true)
  at += 2_000
  shut(press)
  assert.equal(press(buttonIn(new Dialog())), true)
  at += 2_000
  shut(key)
  assert.equal(key(buttonIn(new Dialog())), true)
  at += 2_000
  shut(key)
  key(okOf(new Dialog()), false, 'Tab')
  assert.equal(key(okOf(new Dialog())), true)
})

test('the × of a window, pressed twice by a click or enter, closes two windows', () => {
  for (const pushes of [press, key]) {
    const above = new Dialog()
    assert.equal(pushes(buttonIn(above)), true)
    above.open = false
    at += 100
    assert.equal(pushes(buttonIn(new Dialog())), true)
    at += 2_000
  }
})

test('enter held on the × closes one notice, however long it is held', () => {
  const first = new Dialog()
  assert.equal(key(crossOf(first)), true)
  first.open = false
  for (let n = 0; n < 40; n++) {
    at += 40
    assert.equal(key(okOf(new Dialog()), true), false)
  }
  at += 600
  assert.equal(key(okOf(new Dialog())), true)
})

for (const [by, pushes] of BY) {
  test(`${by} on ok closes a notice: a second one within half a second does not reach the notice under it, a later one does`, () => {
    for (const gap of [10, 125, 410, 490]) {
      const first = new Dialog()
      const second = new Dialog()
      assert.equal(pushes(okOf(first)), true)
      first.open = false
      at += gap
      assert.equal(pushes(okOf(second)), false, `${gap} ms`)
      at += 500
      assert.equal(pushes(okOf(second)), true, 'half a second after')
      at += 2_000
    }
  })
  test(`${by} on ok twice while the notice stays is heard both times`, () => {
    const notice = new Dialog()
    for (const gap of [100, 2_000]) {
      assert.equal(pushes(okOf(notice)), true)
      at += gap
    }
  })
}

test('a quick press on ok in another place, or on ok after the press on another button, is heard', () => {
  const first = new Dialog()
  assert.equal(press(okOf(first)), true)
  first.open = false
  at += 100
  assert.equal(press(okOf(new Dialog()), FAR), true)
  at += 2_000
  closed()
  at += 100
  assert.equal(press(okOf(new Dialog())), true)
})

test('enter held on ok closes one notice, however long it is held', () => {
  const first = new Dialog()
  assert.equal(key(okOf(first)), true)
  first.open = false
  at += 1_500
  assert.equal(key(new Part([]), true), true)
  for (let n = 0; n < 40; n++) {
    at += 40
    assert.equal(key(okOf(new Dialog()), true), false)
  }
  at += 600
  assert.equal(key(okOf(new Dialog())), true)
})

test('another key between two enters, and a click and then enter, are heard', () => {
  const first = new Dialog()
  key(okOf(first))
  first.open = false
  at += 100
  key(okOf(new Dialog()), false, 'Tab')
  assert.equal(key(okOf(new Dialog())), true)
  at += 2_000
  const next = new Dialog()
  press(okOf(next))
  next.open = false
  at += 100
  assert.equal(key(okOf(new Dialog())), true)
})

const personWindow = () => new Part(['dialog', '#profile-popup'])
const openPerson = () => openProfilePopup({ name: 'bob', verified: true, avatar: null })
const INSIDE: [string, string][] = [
  ['the friend button', 'button'],
  ['message', 'button'],
  ['the link on the name', 'a'],
  ['the link on the picture', 'a'],
  ['the ×', 'button']
]
const UNDER: [string, () => Part][] = [
  ...INSIDE.map(([what, mark]): [string, () => Part] => [`${what} that came under the pointer`, () => new Part(['svg'], new Part([mark], personWindow()))]),
  ['the dark area around it', personWindow]
]

for (const [what, make] of UNDER)
  test(`a name opens the person window: a second press on ${what} is not heard, a later one is`, () => {
    for (const pointer of ['mouse', 'touch', 'pen'])
      for (const gap of [30, 120, 400, 490]) {
        assert.equal(press(new Part(['a']), SPOT, pointer), true)
        openPerson()
        const inside = make()
        at += gap
        assert.equal(press(inside, SPOT, pointer), false, `${pointer}, ${gap} ms`)
        at += 300
        assert.equal(press(inside, SPOT, pointer), false, `${pointer}, the third press of the burst`)
        at += 700
        assert.equal(press(inside, SPOT, pointer), true, `${pointer}, later`)
        at += 200
        assert.equal(press(inside, SPOT, pointer), true, `${pointer}, two presses in the open window`)
        at += 2_000
      }
  })

test('a name opens the person window: a press half a second later or in another place is heard, in the window and on the dark area', () => {
  for (const [gap, spot, target] of [
    [500, SPOT, buttonIn(personWindow())],
    [700, SPOT, buttonIn(personWindow())],
    [100, FAR, buttonIn(personWindow())],
    [500, SPOT, personWindow()],
    [700, SPOT, personWindow()],
    [100, FAR, personWindow()]
  ] as const) {
    assert.equal(press(new Part(['a'])), true)
    openPerson()
    at += gap
    assert.equal(press(target, spot), true)
    at += 2_000
  }
})

test('the person window opened by a key right after a press: the next press is heard', () => {
  assert.equal(press(new Part(['a'])), true)
  at += 100
  assert.equal(key(new Part(['a'])), true)
  openPerson()
  at += 100
  assert.equal(press(buttonIn(personWindow())), true)
})

test('a key and a click made by a key are heard in the person window at once', () => {
  assert.equal(press(new Part(['a'])), true)
  openPerson()
  at += 100
  const button = buttonIn(personWindow())
  assert.equal(key(button), true)
  assert.equal(send('click', button, { clientX: 0, clientY: 0 }, '', 0), true)
})
