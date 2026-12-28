import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

import { leave, openPage, setStage, settle } from './fake-page.ts'

await setStage([], '/')

const { createElement, useLayoutEffect, useRef } = await import('react')
const { hearEscape, useLooseEscape } = await import('../src/shared-components/useLooseEscape.ts')
const { useStackPlace } = await import('../src/shared-components/useStackedWindow.ts')

class Spot {
  style = { zIndex: '' }
  held: unknown[] = []
  kind: string
  open = false
  isConnected = true
  constructor(kind = 'button') {
    this.kind = kind
  }
  contains(other: unknown) {
    return other === this || this.held.includes(other)
  }
  closest() {
    return null
  }
  matches(what: string) {
    return what === '[aria-expanded="true"]' ? this.open : what.split(', ').includes(this.kind)
  }
  querySelector() {
    return null
  }
}
const page = document as unknown as EventTarget & { body: unknown; activeElement: unknown; querySelector: (what: string) => unknown; querySelectorAll: (what: string) => unknown[] }
Object.assign(page, { body: new Spot('body') })
const focusOn = (spot: unknown) => {
  page.activeElement = spot
  if (spot === page.body) return
  const e = new Event('focusin')
  Object.defineProperty(e, 'target', { value: spot })
  page.dispatchEvent(e)
}
const text = new Spot('textarea')
const picture = new Spot()
const dialog = new Spot('dialog')
const chat = new Spot('section')
chat.held = [text]
let modal = false
let callSheet = false
let closed = 0
page.querySelector = (what) => ((modal && what.includes('dialog:modal')) || (callSheet && what === '#voice-sheet') ? dialog : null)
page.querySelectorAll = (what) => (modal && what.includes('dialog:modal') ? [dialog] : [])

const Chat = () => {
  const ref = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => void (ref.current = chat as unknown as HTMLElement), [])
  useStackPlace('dm', true)
  useLooseEscape(ref, 'dm', () => void (closed += 1))
  return null
}
const Block = () => (useStackPlace('about-block', true), null)
const Call = () => (useStackPlace('voice', true), null)
const InCall = () => [createElement(Chat, { key: 1 }), createElement(Call, { key: 2 })]
const Both = () => [createElement(Chat, { key: 1 }), createElement(Block, { key: 2 })]

const key = (name: string) => void dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: name }))
const through = (to: unknown = picture) => {
  modal = true
  focusOn(dialog)
  key('Escape')
  modal = false
  focusOn(to)
}

beforeEach(async () => {
  modal = false
  callSheet = false
  closed = 0
  picture.open = false
  focusOn(text)
  await openPage('/', { '/': Chat })
})
afterEach(async () => {
  leave()
  await settle()
})

test('the escape after a window over a chat closes the chat, wherever the focus went back to', () => {
  for (const to of [picture, page.body]) {
    closed = 0
    through(to)
    assert.ok(page.activeElement === to)
    assert.equal(closed, 0)
    key('Escape')
    assert.equal(closed, 1)
  }
})

test('a chat that gets the focus back keeps it and hears escape itself', () => {
  through(text)
  assert.ok(page.activeElement === text)
  key('Escape')
  assert.equal(closed, 0)
})

test('escape stays with a field, an open menu and a button reached later', () => {
  through(new Spot('input'))
  key('Escape')
  through()
  picture.open = true
  key('Escape')
  picture.open = false
  focusOn(new Spot())
  focusOn(picture)
  key('Escape')
  through(page.body)
  page.dispatchEvent(new Event('pointerdown'))
  focusOn(picture)
  key('Escape')
  through(page.body)
  key('Tab')
  focusOn(picture)
  key('Escape')
  assert.equal(closed, 0)
})

test('the escape after a menu or a list that is not a dialog closes the chat', () => {
  for (const from of [picture, new Spot()]) {
    closed = 0
    focusOn(text)
    picture.open = true
    focusOn(picture)
    if (from !== picture) focusOn(from)
    key('Escape')
    assert.equal(closed, 0)
    picture.open = false
    key('Escape')
    assert.equal(closed, 1)
  }
})

test('a button beside something that stays open keeps escape', () => {
  picture.open = true
  focusOn(picture)
  focusOn(new Spot())
  key('Escape')
  key('Escape')
  assert.equal(closed, 0)
})

test('an opener that left the page hands nothing on', () => {
  picture.open = true
  focusOn(picture)
  picture.open = false
  picture.isConnected = false
  focusOn(new Spot())
  key('Escape')
  picture.isConnected = true
  assert.equal(closed, 0)
})

test('a window that lies over the chat closes before it', async () => {
  leave()
  await openPage('/', { '/': Both })
  through()
  key('Escape')
  assert.equal(closed, 0)
})

test('a call window that escape never closes does not hold the chat, the one of a phone does', async () => {
  leave()
  await openPage('/', { '/': InCall })
  callSheet = true
  through()
  key('Escape')
  assert.equal(closed, 0)
  callSheet = false
  through()
  key('Escape')
  assert.equal(closed, 1)
})

test('a sheet leaves an escape alone that something else used', () => {
  let heard = 0
  const used = (e: Event) => e.preventDefault()
  addEventListener('keydown', used)
  const stop = hearEscape(() => false, () => void (heard += 1))
  key('Escape')
  assert.equal(heard, 0)
  removeEventListener('keydown', used)
  key('Escape')
  assert.equal(heard, 1)
  stop()
})
