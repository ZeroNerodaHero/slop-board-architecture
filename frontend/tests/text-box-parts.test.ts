import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import type { RefObject } from 'react'

import { setStage } from './fake-page.ts'
import type { ComposerChange, ComposerElement } from '../src/shared-components/ChatTextBox.tsx'

await setStage([[/shared-components\/Tooltip\.tsx$/, 'export const Tooltip = () => null']], '/groups/club')

const nothing = () => undefined
class Leaf {
  parentNode: Part | null = null
  ownerDocument = document
  nodeType = 1
  nodeName: string
  constructor(name: string) {
    this.nodeName = name
  }
}
class Words extends Leaf {
  data: string
  constructor(words: string) {
    super('#text')
    this.nodeType = 3
    this.data = words
  }
}
class Part extends Leaf {
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  childNodes: Leaf[] = []
  style: Record<string, string> = {}
  attributes = new Map<string, string>()
  scrollHeight = 20
  scrollTop = 0
  clientWidth = 300
  get tagName() {
    return this.nodeName
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null
  }
  get firstChild() {
    return this.childNodes[0] ?? null
  }
  set textContent(words: string) {
    this.childNodes = words ? [new Words(words)] : []
  }
  appendChild(child: Leaf) {
    child.parentNode = this
    this.childNodes.push(child)
  }
  insertBefore(child: Leaf) {
    this.appendChild(child)
  }
  removeChild(child: Leaf) {
    child.parentNode = null
    this.childNodes = this.childNodes.filter((one) => one !== child)
  }
  replaceChildren(...children: Leaf[]) {
    this.childNodes = children
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  hasAttribute(name: string) {
    return this.attributes.has(name)
  }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.attributes.set(name, '')
    else this.attributes.delete(name)
  }
  contains(other: Leaf | null) {
    for (let at = other; at; at = at.parentNode) if (at === this) return true
    return false
  }
  closest(name: string): Part | null {
    return this.nodeName === name.toUpperCase() ? this : (this.parentNode?.closest(name) ?? null)
  }
  addEventListener = nothing
  removeEventListener = nothing
  focus() {
    Object.assign(document, { activeElement: this })
  }
}
const make = (name: string) => new Part(name.toUpperCase())
Object.assign(document, {
  createElement: make,
  createElementNS: (_: string, name: string) => make(name),
  createTextNode: (words: string) => new Words(words),
  getSelection: () => null,
  createRange: () => ({ setStart: nothing, setEnd: nothing })
})
Object.assign(globalThis, {
  Node: Object.assign(Leaf, { TEXT_NODE: 3 }),
  Element: Part,
  HTMLElement: Part,
  HTMLImageElement: class {},
  getComputedStyle: () => ({ minHeight: '44px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', lineHeight: '20px', fontSize: '14px' })
})

const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { ChatTextBox } = await import('../src/shared-components/ChatTextBox.tsx')

interface Shown {
  ref: RefObject<ComposerElement | null>
  form: Part
  close: () => void
}
const open: Shown[] = []

function show(value: string, onChange: (e: ComposerChange) => void = nothing): Shown {
  const ref: RefObject<ComposerElement | null> = { current: null }
  const form = make('form')
  const root = createRoot(form as unknown as Element)
  flushSync(() => root.render(createElement(ChatTextBox, { ref, value, onChange, emotes: false })))
  const one = { ref, form, close: () => flushSync(() => root.unmount()) }
  open.push(one)
  return one
}

afterEach(() => {
  for (const one of open.splice(0)) one.close()
  Object.assign(document, { activeElement: null })
})

const PARTS = ['value', 'selectionStart', 'selectionEnd', 'form', 'setSelectionRange', 'insertText']
const partOf = (el: Element, name: string) => {
  const { get, value } = Object.getOwnPropertyDescriptor(el, name)!
  return get ?? value
}

test('all text boxes have the same parts', () => {
  const [group, friend] = [show('to the group').ref.current!, show('to a friend').ref.current!]
  assert.deepEqual(PARTS.filter((name) => partOf(group, name) !== partOf(friend, name)), [])
})

test('each text box answers for itself', () => {
  const said: string[] = []
  const group = show('to the group', (e) => said.push(`group: ${e.target.value}`))
  const friend = show('to a friend', (e) => said.push(`friend: ${e.target.value}`))
  const [one, other] = [group.ref.current!, friend.ref.current!]
  one.setSelectionRange(3, 6)
  other.setSelectionRange(0, 2)
  assert.deepEqual([one, other].map((el) => [el.value, el.selectionStart, el.selectionEnd]), [['to the group', 3, 6], ['to a friend', 0, 2]])
  assert.deepEqual([(one.form as unknown) === group.form, (other.form as unknown) === friend.form], [true, true])
  one.insertText('our')
  other.insertText('for')
  assert.deepEqual(said, ['group: to our group', 'friend: for a friend'])
  assert.deepEqual([one.value, one.selectionStart, other.value, other.selectionStart], ['to our group', 6, 'for a friend', 3])
})

test('a text box that left the page still says its words', () => {
  const { ref, close } = show('to the group')
  const el = ref.current!
  close()
  assert.deepEqual([el.value, el.selectionStart, ref.current === null], ['to the group', 12, true])
})
