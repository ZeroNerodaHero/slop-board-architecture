import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, setStage, settle } from './fake-page.ts'

const SHELL = ({ children }: { children: unknown }) => children
await setStage(
  [
    [/\/Tooltip\.tsx$/, `export const Tooltip = ${SHELL}`],
    [/\/human\.tsx$/, 'export const useHumanTokens = () => ({ take: async () => undefined, widget: null, check: null })'],
    [/\/ComposerSlot\.tsx$/, 'export const ComposerSlot = ({ lead }) => lead']
  ],
  '/',
  /\/(compose|strip|Reorderable|AttachViews)\.tsx$/
)
Object.assign(globalThis, {
  Image: class {
    onerror = () => undefined
    set src(_: string) {
      queueMicrotask(() => this.onerror())
    }
  }
})

const { flushSync } = await import('react-dom')
const { createElement, useState } = await import('react')
const { NewThreadDialog, ReplyComposer } = await import('../src/app/board/compose.tsx')
const { dropDraft, readDrafts } = await import('../src/app/board/drafts.ts')
const { AttachPanel } = await import('../src/shared-components/AttachViews.tsx')
const { rowPressedTwice, spendPress, tilePressedTwice } = await import('../src/infra/double-press.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

type Props = Record<string, unknown> & { onClick?: (e: object) => void; onChange?: (e: object) => void }
type Node = Record<string, unknown> & { up?: Node | null }
let nodes: Node[] = []
const make = document.createElement.bind(document) as unknown as (name: string) => Node
Object.assign(document, {
  createElement: (name: string) => {
    const node: Node = make(name)
    const take = (child: Node) => void (child.up = node)
    nodes.push(Object.assign(node, { closest: () => null, appendChild: take, insertBefore: take, removeChild: (child: Node) => void (child.up = null) }))
    return node
  }
})
const onPage = (node: Node | null | undefined): boolean => node === undefined || (node !== null && onPage(node.up))
const propsOf = (node: Node) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props
const live = () => nodes.filter(onPage).map(propsOf)
const pictures = () => live().flatMap((props) => (String(props?.src).startsWith('blob:') ? [props.src] : []))

let at = 1_000
mock.method(performance, 'now', () => at)
const FIRST = { clientX: 300, clientY: 200 }
const NEXT = { clientX: 378, clientY: 200 }
const press = async (which: number, spot: object, detail = 1) => {
  const node = nodes.filter(onPage).filter((one) => /^remove( image)?$/.test(String(propsOf(one)?.['aria-label'])))[which]
  assert.ok(node, `no picture ${which + 1}`)
  const target = { get isConnected() { return onPage(node) } }
  flushSync(() => propsOf(node).onClick!({ stopPropagation: () => undefined, nativeEvent: { ...spot, detail, timeStamp: at, target } }))
  await settle()
}

const send = (type: string, spot: object, detail: number) => {
  let stopped = false
  const event = Object.assign(new Event(type, { cancelable: true }), spot, { detail, stopPropagation: () => void (stopped = true) })
  Object.defineProperty(event, 'timeStamp', { value: at })
  dispatchEvent(event)
  return { stopped, prevented: event.defaultPrevented }
}
const PRESS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick']
const pressPage = (spot: object) => PRESS.map((type) => ({ type, ...send(type, spot, type.startsWith('pointer') ? 0 : 1) }))
const HEARD = PRESS.map((type) => ({ type, stopped: false, prevented: false }))
const NOTHING = PRESS.map((type) => ({ type, stopped: true, prevented: !type.startsWith('pointer') }))
const take = async (which: number, spot: object) => {
  send('pointerdown', spot, 0)
  await press(which, spot)
}

const files = () => [1, 2, 3, 4].map((n) => new File([String(n)], `${n}.png`, { type: 'image/png' }))
const pick = async () => {
  const input = live().find((props) => props?.type === 'file')
  assert.ok(input, 'no file box')
  input.onChange!({ target: { files: files(), value: '' } })
  await settle()
}
const Panel = () => {
  const [held, setHeld] = useState(() => files().map((file) => ({ key: file.name, file, previewUrl: URL.createObjectURL(file), status: 'ready' })))
  const images = { pictures: held, video: null, max: 10, input: { current: null }, onRemovePicture: (key: string) => setHeld((prev) => prev.filter((one) => one.key !== key)), onMovePicture: () => undefined }
  return createElement('div', null, createElement(AttachPanel, { id: 'chat-picture', images } as never))
}
const Thread = () => createElement(NewThreadDialog, { board: 'tech', boardTitle: 'tech', postMax: 2000, initialFile: null, onClose: () => undefined })
const Reply = () => createElement(ReplyComposer, { board: 'tech', slug: 'hi', title: 'hi', reply: null, take: async () => undefined, onTray: () => undefined, onClearReply: () => undefined, onSent: () => undefined } as never)

const PLACES = [
  { what: 'a chat', page: Panel, fill: settle },
  { what: 'a reply', page: Reply, fill: pick },
  { what: 'a new thread', page: Thread, fill: pick }
]

beforeEach(() => {
  nodes = []
  at += 2_000
})
afterEach(() => {
  leave()
  queryClient.clear()
  for (const draft of readDrafts()) dropDraft(draft.id)
})

for (const { what, page, fill } of PLACES) {
  const open = async () => {
    await openPage('/', { '/': page })
    await fill()
    const all = pictures()
    assert.equal(new Set(all).size, 4)
    return all
  }

  for (const gap of [40, 150, 300, 450])
    test(`${what}: a second click ${gap} ms later in the same place leaves the next picture`, async () => {
      const all = await open()
      await press(0, FIRST)
      at += gap
      await press(0, FIRST, 2)
      assert.deepEqual(pictures(), all.slice(1))
    })

  test(`${what}: a click half a second later takes the next picture`, async () => {
    const all = await open()
    await press(0, FIRST)
    at += 500
    await press(0, FIRST)
    assert.deepEqual(pictures(), all.slice(2))
  })

  test(`${what}: quick clicks on two pictures take both`, async () => {
    const all = await open()
    await press(0, FIRST)
    at += 200
    await press(1, NEXT)
    assert.deepEqual(pictures(), [all[1], all[3]])
  })

  test(`${what}: quick key presses take a picture each`, async () => {
    const all = await open()
    await press(0, FIRST, 0)
    at += 60
    await press(0, FIRST, 0)
    assert.deepEqual(pictures(), all.slice(2))
  })

  test(`${what}: a second press in the place of the last picture reaches nothing, one half a second later does`, async () => {
    const all = await open()
    for (const _ of all.slice(1)) await press(0, FIRST, 0)
    await take(0, FIRST)
    assert.deepEqual(pictures(), [])
    at += 200
    assert.deepEqual(pressPage(FIRST), NOTHING)
    at += 500
    assert.deepEqual(pressPage(FIRST), HEARD)
  })

  test(`${what}: a press somewhere else and a key right after are heard`, async () => {
    await open()
    await take(0, FIRST)
    at += 100
    assert.deepEqual(send('click', FIRST, 0), { stopped: false, prevented: false })
    assert.deepEqual(pressPage(NEXT), HEARD)
  })

  test(`${what}: a key pressed after a held press is heard`, async () => {
    await open()
    await take(0, FIRST)
    at += 100
    assert.deepEqual(pressPage(FIRST), NOTHING)
    assert.deepEqual(send('click', { clientX: 0, clientY: 0 }, 0), { stopped: false, prevented: false })
  })
}

test('a × that took nothing away holds nothing back', () => {
  send('pointerdown', FIRST, 0)
  assert.equal(tilePressedTwice({ ...FIRST, detail: 1, timeStamp: at, target: { isConnected: true } } as never), false)
  at += 100
  assert.deepEqual(pressPage(FIRST), HEARD)
})

const row = (target: object, spot: object = FIRST, detail = 1) => rowPressedTwice({ ...spot, detail, timeStamp: at, target } as never)
const takeRow = (target: object, spot: object = FIRST) => {
  assert.deepEqual(pressPage(spot), HEARD)
  return row(target, spot)
}

for (const gap of [40, 150, 300, 450])
  test(`a list whose row went: a second press ${gap} ms later in the same place reaches nothing`, () => {
    assert.equal(takeRow({ isConnected: false }), false)
    at += gap
    assert.deepEqual(pressPage(FIRST), NOTHING)
  })

test('a list whose row went: a press half a second later is heard', () => {
  takeRow({ isConnected: false })
  at += 500
  assert.deepEqual(pressPage(FIRST), HEARD)
})

test('a list whose row went: a press somewhere else and a key right after are heard', () => {
  takeRow({ isConnected: false })
  at += 100
  assert.deepEqual(send('click', FIRST, 0), { stopped: false, prevented: false })
  assert.deepEqual(pressPage(NEXT), HEARD)
})

test('a list whose row is still there holds nothing back', () => {
  takeRow({ isConnected: true })
  at += 100
  assert.deepEqual(pressPage(FIRST), HEARD)
})

test('a row taken by a key holds nothing back', () => {
  assert.equal(row({ isConnected: false }, FIRST, 0), false)
  at += 100
  assert.deepEqual(pressPage(FIRST), HEARD)
})

test('rows declined one after the other in the same place, half a second apart, all count', () => {
  for (let n = 0; n < 4; n++) {
    assert.equal(takeRow({ isConnected: false }), false)
    at += 500
  }
})

const pressBy = (pointerType: string, count: number, spot: object = FIRST) =>
  PRESS.filter((type) => type !== 'dblclick' || count === 2).map((type) => send(type, { ...spot, pointerType, pointerId: 1 }, type.startsWith('pointer') ? 0 : count).stopped)
const clickHeard = (pointerType: string, count: number, spot?: object) => !pressBy(pointerType, count, spot)[4]
const closes = (pointerType: string, count = 1) => {
  assert.equal(clickHeard(pointerType, count), true)
  spendPress({ detail: count } as MouseEvent)
}

test('a form closed by save or cancel: a mouse goes by the count of the browser, whatever the time and the place', () => {
  for (const gap of [0, 40, 450, 900]) {
    closes('mouse')
    at += gap
    assert.deepEqual(pressBy('mouse', 2), [false, false, true, true, true, true])
    at += gap
    assert.equal(clickHeard('mouse', 3, NEXT), false)
    at += 10
    assert.equal(clickHeard('mouse', 1), true)
    assert.equal(clickHeard('mouse', 2), true)
    at += 2_000
  }
})

test('a form closed by save or cancel: a single click of a mouse right after it is heard', () => {
  for (const spot of [FIRST, NEXT]) {
    closes('mouse')
    at += 20
    assert.equal(clickHeard('mouse', 1, spot), true)
    at += 2_000
  }
})

test('a form closed by save or cancel: a tap in the same place within half a second reaches nothing, a later one or one elsewhere does', () => {
  for (const gap of [40, 150, 300, 450]) {
    closes('touch')
    at += gap
    assert.deepEqual(pressBy('touch', 1), [true, true, true, true, true])
    at += gap
    assert.equal(clickHeard('touch', 1), false)
    at += 500
    assert.equal(clickHeard('touch', 1), true)
    at += 2_000
  }
  closes('touch')
  at += 40
  assert.equal(clickHeard('touch', 1, NEXT), true)
})

test('a form closed by save or cancel: a key is heard and ends the hold, and so do typed words', () => {
  for (const type of ['keydown', 'input'])
    for (const [pointer, count] of [['mouse', 2], ['touch', 1]] as const) {
      closes(pointer)
      at += 40
      assert.equal(send('click', FIRST, 0).stopped, false)
      assert.equal(send(type, {}, 0).stopped, false)
      assert.equal(clickHeard(pointer, count), true)
      at += 2_000
    }
})

test('a form closed by a key holds nothing back, and a save that comes as the second click is heard', () => {
  assert.equal(clickHeard('mouse', 1), true)
  spendPress({ detail: 0 } as MouseEvent)
  at += 100
  closes('mouse', 2)
  at += 100
  assert.equal(clickHeard('mouse', 3), false)
  at += 2_000
  closes('touch', 2)
})
