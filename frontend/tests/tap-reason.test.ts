import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { startClock } from './clock.ts'
import { leave, openPage, pass, setStage } from './fake-page.ts'

interface Handlers {
  onPointerDown: (e: object) => void
  onPointerUp: (e: object) => void
  onPointerCancel: () => void
}
const seen = globalThis as unknown as { tips: { open: boolean; content: string | null }; tap: Handlers; set: (why: string | null) => void }

await setStage([[/shared-components\/Tooltip\.tsx$/, 'export const Tooltip = ({ content, open, children }) => { globalThis.tips = { content, open }; return children };']], '/')
const { useLayoutEffect, useState } = await import('react')
const { flushSync } = await import('react-dom')
const { TapReason } = await import('../src/shared-components/TapReason.tsx')

const WHY = 'one list stays'
startClock()
let touchDevice = true
const setWhy = (why: string | null) => flushSync(() => seen.set(why))
const heard = new Map<string, Set<(e: object) => void>>()

function Page() {
  const [why, set] = useState<string | null>(WHY)
  const made = TapReason({ why, id: 'why', children: 'control' })
  useLayoutEffect(() => {
    seen.tap = made.props as Handlers
    seen.set = set
  })
  return made
}

const count = (type: string) => heard.get(type)?.size ?? 0
const fire = (type: string, e: object) => flushSync(() => [...(heard.get(type) ?? [])].forEach((run) => run(e)))
const at = (pointerType: string, more = {}) => ({ pointerType, isPrimary: true, pointerId: 1, clientX: 50, clientY: 50, target: null, currentTarget: { contains: () => true }, ...more })
const press = (pointerType = 'touch', up = {}) =>
  flushSync(() => {
    seen.tap.onPointerDown(at(pointerType))
    seen.tap.onPointerUp(at(pointerType, up))
  })

const real = { add: window.addEventListener, remove: window.removeEventListener, match: window.matchMedia }
beforeEach(async () => {
  touchDevice = true
  heard.clear()
  Object.assign(globalThis, { Node: class {}, IntersectionObserver: class { observe() {} disconnect() {} } })
  Object.assign(window, {
    matchMedia: (query: string) => ({ matches: query === '(hover: none) and (pointer: coarse)' && touchDevice, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (type: string, run: (e: object) => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(run),
    removeEventListener: (type: string, run: (e: object) => void) => void heard.get(type)?.delete(run)
  })
  await openPage('/', { '/': Page })
})
afterEach(() => {
  leave()
  Object.assign(window, { addEventListener: real.add, removeEventListener: real.remove, matchMedia: real.match })
})

test('a tap with a finger shows the reason and it goes by itself', async () => {
  assert.deepEqual(seen.tips, { content: WHY, open: false })
  press()
  assert.equal(seen.tips.open, true)
  await pass(2900)
  assert.equal(seen.tips.open, true)
  await pass(200)
  assert.equal(seen.tips.open, false)
})

test('a tap can say other words in another place than the mouse is told, and only while it stands', () => {
  const tipOf = (made: { props: { children: unknown } }) => (made.props.children as { props: Record<string, unknown> }[])[0]!.props
  let made: ReturnType<typeof TapReason>
  const Tile = () => (made = TapReason({ why: WHY, tip: 'ban: remove for good', at: 'left', tapAt: ['top', 'bottom'], className: 'max-w-72', tapClassName: 'max-w-40', children: 'control' }))
  const read = () => (({ content, at, sides, className }) => ({ content, at, sides, className }))(tipOf(made) as { content: string; at: string; sides?: string[]; className: string })
  return openPage('/', { '/': Tile }).then(() => {
    assert.deepEqual(read(), { content: 'ban: remove for good', at: 'left', sides: undefined, className: 'max-w-72' })
    const tap = made.props as Handlers
    flushSync(() => {
      tap.onPointerDown(at('touch'))
      tap.onPointerUp(at('touch'))
    })
    assert.deepEqual(read(), { content: WHY, at: 'left', sides: ['top', 'bottom'], className: 'w-max whitespace-normal max-w-40' })
  })
})

test('a second tap starts the time again', async () => {
  press()
  await pass(2000)
  press()
  await pass(2000)
  assert.equal(seen.tips.open, true)
  await pass(1100)
  assert.equal(seen.tips.open, false)
})

test('a mouse, a pen and a finger on a computer show nothing', () => {
  press('mouse')
  press('pen')
  assert.equal(seen.tips.open, false)
  touchDevice = false
  press()
  assert.equal(seen.tips.open, false)
})

test('a swipe and a scroll that took the finger show nothing', () => {
  press('touch', { clientY: 80 })
  assert.equal(seen.tips.open, false)
  flushSync(() => {
    seen.tap.onPointerDown(at('touch'))
    seen.tap.onPointerCancel()
    seen.tap.onPointerUp(at('touch'))
  })
  assert.equal(seen.tips.open, false)
})

test('a press elsewhere and a scroll of what holds it take it away, another list does not', () => {
  press()
  fire('pointerdown', { target: null })
  assert.equal(seen.tips.open, false)
  const list = (holds: boolean) => Object.assign(new Node(), { contains: () => holds })
  press()
  fire('scroll', { target: list(false) })
  assert.equal(seen.tips.open, true)
  fire('scroll', { target: list(true) })
  assert.equal(seen.tips.open, false)
})

test('a control that is on again takes it away, and it does not come back with the next reason', () => {
  press()
  setWhy(null)
  assert.deepEqual(seen.tips, { content: null, open: false })
  setWhy(WHY)
  assert.deepEqual(seen.tips, { content: WHY, open: false })
  setWhy(null)
  press()
  setWhy(WHY)
  assert.equal(seen.tips.open, false)
})

test('nothing is left running when the control goes away', () => {
  const cleared = mock.method(globalThis, 'clearTimeout')
  press()
  assert.equal(count('scroll'), 1)
  const before = cleared.mock.callCount()
  leave()
  assert.ok(cleared.mock.callCount() > before)
  assert.equal(count('scroll') + count('pointerdown'), 0)
  cleared.mock.restore()
})

test('a button inside that works does not tell the reason, one that is off does', () => {
  class Part {
    off: boolean
    constructor(off: boolean) {
      this.off = off
    }
    closest = () => (this.off ? null : this)
  }
  const was = globalThis.Element
  Object.assign(globalThis, { Element: Part })
  press('touch', { target: new Part(false) })
  assert.equal(seen.tips.open, false)
  press('touch', { target: new Part(true) })
  assert.equal(seen.tips.open, true)
  Object.assign(globalThis, { Element: was })
})
