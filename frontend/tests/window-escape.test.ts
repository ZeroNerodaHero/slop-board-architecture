import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, pass, setStage } from './fake-page.ts'

await setStage([], '/')

const { createElement } = await import('react')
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
  querySelectorAll: () => modals.filter((modal) => modal.open)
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
