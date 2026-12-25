import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

import { createElement, type KeyboardEvent, type PointerEvent } from 'react'
import { renderToString } from 'react-dom/server'

await import('./alias.ts')

class Box extends EventTarget {
  tabIndex = 0
  style = { outline: '' }
  attributes = new Set<string>()
  tagName = 'DIV'
  focus() {
    const was = page.activeElement
    page.activeElement = this
    was?.dispatchEvent(new Event('blur'))
  }
  removeAttribute(name: string) {
    if (name === 'tabindex') this.tabIndex = 0
  }
  matches() {
    return false
  }
}
const page = Object.assign(new EventTarget(), { activeElement: null as Box | null })
const { removeEventListener } = page
page.removeEventListener = (type, listener, how) => removeEventListener.call(page, type, listener, how === true ? { capture: true } : how)
Object.assign(globalThis, { document: page, HTMLElement: Box, HTMLTextAreaElement: class {}, HTMLInputElement: class {} })

const { useRetryFocus } = await import('../src/shared-components/useRetryFocus.ts')
type Retry = ReturnType<typeof useRetryFocus>

let field: Box
let list: Box
let button: Box
let retry: Retry
function hook(touch: boolean): Retry {
  const made: Retry[] = []
  const Host = ({ take }: { take: (retry: Retry) => void }) => {
    take(useRetryFocus({ current: field as unknown as HTMLElement }, { current: list as unknown as HTMLElement }, touch))
    return null
  }
  renderToString(createElement(Host, { take: (one) => void made.push(one) }))
  return made[0]!
}
const point = (pointerType: string) => retry.hand.onPointerDown({ pointerType } as PointerEvent)
const type = (key: string) => retry.hand.onKeyDown({ key, nativeEvent: { key, isComposing: false } } as unknown as KeyboardEvent)
const stroke = (repeat: boolean) => {
  const e = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter', repeat })
  page.dispatchEvent(e)
  return e.defaultPrevented
}
const back = () => retry.returned(button as unknown as HTMLElement)

beforeEach(() => {
  ;[field, list, button] = [new Box(), new Box(), new Box()]
  retry = hook(false)
  button.focus()
})

test('try again pressed by a finger rests on the list and never on the box', () => {
  point('touch')
  retry.pressed()
  assert.equal(page.activeElement, list)
  assert.equal(list.tabIndex, -1)
  field.focus()
  assert.equal(list.tabIndex, 0)
  assert.equal(list.style.outline, '')
})

test('try again pressed by mouse or key goes on in the box', () => {
  point('mouse')
  retry.pressed()
  assert.equal(page.activeElement, field)
  button.focus()
  type('Enter')
  retry.pressed()
  assert.equal(page.activeElement, field)
})

test('a held enter does nothing after try again, and the next key works', () => {
  type('Enter')
  retry.pressed()
  assert.equal(stroke(true), true)
  assert.equal(stroke(false), false)
  assert.equal(stroke(true), false)
})

test('when it fails again the focus goes back to try again only after a key and only when nothing moved it', () => {
  type('Enter')
  retry.pressed()
  back()
  assert.equal(page.activeElement, button)
  type('Enter')
  retry.pressed()
  stroke(false)
  back()
  assert.equal(page.activeElement, field)
  button.focus()
  point('mouse')
  retry.pressed()
  back()
  assert.equal(page.activeElement, field)
})
