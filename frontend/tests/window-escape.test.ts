import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, pass, setStage } from './fake-page.ts'

await setStage([], '/')

const { createElement } = await import('react')
const { holdEscape, installOneEscape } = await import('../src/infra/window-escape.ts')
const { useDialogBox } = await import('../src/shared-components/debug/useDialogBox.ts')

class Modal extends EventTarget {
  open = true
  held: Modal[] = []
  asked = 0
  constructor(refuses = false) {
    super()
    this.addEventListener('cancel', (e) => {
      this.asked += 1
      if (refuses) e.preventDefault()
    })
  }
  contains(other: unknown): boolean {
    return other === this || this.held.some((modal) => modal.contains(other))
  }
  close() {
    this.open = false
  }
}

let modals: Modal[] = []
const make = document.createElement.bind(document)
Object.assign(document, {
  createElement: (name: string) => Object.assign(make(name), { show: () => undefined }),
  querySelectorAll: () => modals.filter((modal) => modal.open),
  elementFromPoint: () => null
})
const focusOn = (on: unknown) => Object.assign(document, { activeElement: on })
const Window = ({ id }: { id: 'messages' | 'timings' }) => createElement('dialog', { ref: useDialogBox(id).dialogRef })
const Messages = () => createElement(Window, { id: 'messages' })
const Both = () => [createElement(Window, { key: 1, id: 'messages' }), createElement(Window, { key: 2, id: 'timings' })]
const press = (more: object = {}, taken = false) => {
  const e = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape', ...more })
  if (taken) e.preventDefault()
  dispatchEvent(e)
  return e
}
const open = () => modals.map((modal) => modal.open)

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  modals = []
  focusOn(null)
})

afterEach(() => {
  leave()
  mock.timers.reset()
})

for (const [what, Windows] of [
  ['a debug window', Messages],
  ['both debug windows', Both]
] as const) {
  test(`escape closes settings with ${what} opened from there`, async () => {
    modals = [new Modal()]
    await openPage('/', { '/': Windows as () => null })
    assert.equal(press().defaultPrevented, true)
    await pass(50)
    assert.deepEqual(open(), [false])
    assert.equal(modals[0]!.asked, 1)
    assert.equal(press().defaultPrevented, false)
  })
}

test('settings are still open for everything else that hears the key', async () => {
  modals = [new Modal()]
  await openPage('/', { '/': Messages as () => null })
  let seen: boolean[] = []
  const later = () => (seen = open())
  addEventListener('keydown', later)
  press()
  removeEventListener('keydown', later)
  assert.deepEqual(seen, [true])
  await pass(50)
  assert.deepEqual(open(), [false])
})

test('of two modals under the window only the inner one closes, then the other', async () => {
  const confirm = new Modal()
  const settings = new Modal()
  settings.held = [confirm]
  modals = [settings, confirm]
  focusOn(confirm)
  await openPage('/', { '/': Messages as () => null })
  press()
  await pass(50)
  assert.deepEqual(open(), [true, false])
  focusOn(settings)
  press()
  await pass(50)
  assert.deepEqual(open(), [false, false])
})

test('a modal that refuses to close stays', async () => {
  modals = [new Modal(true)]
  await openPage('/', { '/': Messages as () => null })
  press()
  await pass(50)
  assert.deepEqual(open(), [true])
  assert.equal(modals[0]!.asked, 1)
})

test('the browser keeps the key for a modal opened after the window', async () => {
  modals = [new Modal()]
  await openPage('/', { '/': Messages as () => null })
  modals.push(new Modal())
  assert.equal(press().defaultPrevented, false)
  await pass(50)
  assert.deepEqual(open(), [true, true])
})

test('a half typed word, a key somebody took and another key close nothing', async () => {
  modals = [new Modal()]
  await openPage('/', { '/': Messages as () => null })
  press({ isComposing: true })
  press({ keyCode: 229 })
  press({ key: 'Enter' })
  press({}, true)
  await pass(50)
  assert.deepEqual(open(), [true])
})

test('the key is the browser\'s again once the window is closed', async () => {
  modals = [new Modal()]
  await openPage('/', { '/': Messages as () => null })
  leave()
  assert.equal(press().defaultPrevented, false)
  await pass(50)
  assert.deepEqual(open(), [true])
})

const hold = (modal: Modal) => holdEscape(modal as unknown as HTMLDialogElement)

test('a window that refuses is asked at every escape and the browser never gets the key', async () => {
  const form = new Modal(true)
  modals = [form]
  const stop = hold(form)
  for (let n = 1; n <= 4; n += 1) {
    assert.equal(press().defaultPrevented, true)
    await pass(50)
    assert.equal(form.asked, n)
  }
  assert.deepEqual(open(), [true])
  stop()
  assert.equal(press().defaultPrevented, false)
})

test('escape on a question over a window that refuses closes the question only', async () => {
  const form = new Modal(true)
  const question = new Modal()
  modals = [form, question]
  const stop = hold(form)
  assert.equal(press().defaultPrevented, true)
  await pass(50)
  assert.deepEqual(open(), [true, false])
  assert.equal(form.asked, 0)
  stop()
})

test('two windows that refuse ask only the top one, once', async () => {
  const form = new Modal(true)
  const question = new Modal(true)
  modals = [form, question]
  const stops = [hold(form), hold(question)]
  press()
  await pass(50)
  assert.deepEqual([form.asked, question.asked], [0, 1])
  stops.forEach((stop) => stop())
})

test('with a debug window open a window that refuses is still asked once', async () => {
  const form = new Modal(true)
  modals = [form]
  await openPage('/', { '/': Messages as () => null })
  const stop = hold(form)
  press()
  await pass(50)
  assert.equal(form.asked, 1)
  assert.deepEqual(open(), [true])
  stop()
})

test('a window that refuses leaves a half typed word, a key somebody took and another key', async () => {
  const form = new Modal(true)
  modals = [form]
  const stop = hold(form)
  assert.equal(press({ isComposing: true }).defaultPrevented, false)
  assert.equal(press({ keyCode: 229 }).defaultPrevented, false)
  assert.equal(press({ key: 'Enter' }).defaultPrevented, false)
  press({}, true)
  await pass(50)
  assert.equal(form.asked, 0)
  stop()
})

test('a held escape asks a window that refuses once', async () => {
  const form = new Modal(true)
  modals = [form]
  const stop = hold(form)
  press()
  for (let n = 0; n < 5; n += 1) assert.equal(press({ repeat: true }).defaultPrevented, true)
  await pass(50)
  assert.equal(form.asked, 1)
  stop()
})

test('a window that refuses but is not open leaves the key', () => {
  modals = [new Modal()]
  const stop = hold(new Modal(true))
  assert.equal(press().defaultPrevented, false)
  stop()
})

test('an escape that is held down is heard once, every other key and a composed word as before', () => {
  installOneEscape()
  const heard: string[] = []
  const hear = (e: Event) => void heard.push((e as KeyboardEvent).key)
  addEventListener('keydown', hear, { capture: true })
  addEventListener('keydown', hear)
  const first = press()
  const again = [press({ repeat: true }), press({ repeat: true })]
  assert.deepEqual([first.defaultPrevented, again.map((e) => e.defaultPrevented), heard], [false, [true, true], ['Escape', 'Escape']])
  heard.length = 0
  for (const more of [{ key: 'a', repeat: true }, { key: 'Enter', repeat: true }, { repeat: true, isComposing: true }, { repeat: true, keyCode: 229 }, {}]) assert.equal(press(more).defaultPrevented, false)
  assert.equal(heard.length, 10)
  removeEventListener('keydown', hear, { capture: true })
  removeEventListener('keydown', hear)
})
