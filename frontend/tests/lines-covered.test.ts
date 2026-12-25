import assert from 'node:assert/strict'
import { test } from 'node:test'

import { hides, linesCovered } from '../src/infra/lines-covered.ts'

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
const PHONE = box(0, 60, 390, 760)
const DESK = box(320, 200, 960, 700)

for (const [what, cover, lines, want] of [
  ['settings, the whole phone', box(0, 0, 390, 844), PHONE, true],
  ['the group drawer, nine tenths wide', box(39, 0, 390, 844), PHONE, true],
  ['the menu, all but a strip', box(19.5, 0, 390, 844), PHONE, true],
  ['the group drawer half pulled out', box(200, 0, 551, 844), PHONE, false],
  ['a confirm sheet at the bottom', box(0, 560, 390, 844), PHONE, false],
  ['a pin list from the top', box(0, 60, 390, 500), PHONE, false],
  ['a small window in the middle', box(480, 300, 800, 600), DESK, false],
  ['a wide window that leaves the last lines free', box(300, 100, 980, 660), DESK, false],
  ['a window as big as the lines', box(320, 200, 960, 700), DESK, true],
  ['settings over a narrow chat', box(160, 60, 1120, 740), DESK, true]
] as const) test(`${what} ${want ? 'hides' : 'leaves'} the lines`, () => assert.equal(hides(cover, lines), want))

const WIDE = box(384, 480, 723, 818)
const NARROW = box(384, 280, 723, 618)
const SETTINGS = box(240, 110, 1200, 790)
const FRIENDS = box(272, 95.5, 752, 604.5)
for (const [what, cover, lines, want] of [
  ['settings at 1440x900, 28 px short of the last line', SETTINGS, WIDE, true],
  ['the friends window at 1024x700, 13.5 px short of it', FRIENDS, NARROW, true],
  ['a window a tenth short, half above and half below', box(300, 497, 800, 801), WIDE, true],
  ['settings at 1920x1080, a third short', box(480, 200, 1440, 880), box(384, 660, 723, 998), false],
  ['a window more than a tenth short, above and below together', box(300, 500, 800, 798), WIDE, false],
  ['the friends window at 1440x900, a third free beside it', box(480, 195.5, 960, 704.5), WIDE, false]
] as const) {
  test(`${what}, ${want ? 'hides' : 'leaves'} the lines when it blocks the page`, () => assert.equal(hides(cover, lines, true), want))
  test(`${what}, leaves the lines when the page can still be used`, () => assert.equal(hides(cover, lines), false))
}

interface Fake {
  at: ReturnType<typeof box>
  z?: string
  visibility?: string
  modal?: boolean
  holds?: unknown
  after?: boolean
}
const element = ({ at, z = 'auto', visibility = 'visible', modal = false, holds, after = true }: Fake) => ({
  parentElement: null,
  style: { zIndex: z, visibility },
  after,
  getBoundingClientRect: () => at,
  contains: (other: unknown) => other === holds,
  closest: () => (modal ? {} : null),
  compareDocumentPosition: (other: { after: boolean }) => (other.after ? 4 : 2)
})
type Element_ = ReturnType<typeof element>
let covers: Element_[] = []
const page = { fullscreenElement: null as Element_ | null, querySelectorAll: () => covers }
Object.assign(globalThis, {
  window: { innerWidth: 390, innerHeight: 844 },
  document: page,
  Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
  getComputedStyle: (el: Element_) => el.style
})
const covered = (lines: Element_ | null, over: Element_[] = []) => {
  covers = over
  return linesCovered(() => lines as unknown as HTMLElement | null)
}
const ALL = box(0, 0, 390, 844)

test('lines nothing lies over, and lines not drawn, are not covered', () => {
  assert.equal(covered(element({ at: PHONE })), false)
  assert.equal(covered(null, [element({ at: ALL })]), false)
  assert.equal(covered(element({ at: box(0, 900, 390, 1600) }), [element({ at: ALL })]), false)
})

test('lines hidden behind search results are covered', () => {
  assert.equal(covered(element({ at: PHONE, visibility: 'hidden' })), true)
})

test('a closed drawer that keeps its place covers nothing', () => {
  assert.equal(covered(element({ at: PHONE }), [element({ at: ALL, visibility: 'hidden' })]), false)
})

test('the window the lines are in, and one under it, cover nothing', () => {
  const lines = element({ at: PHONE, z: '51' })
  assert.equal(covered(lines, [element({ at: ALL, z: '51', holds: lines })]), false)
  assert.equal(covered(lines, [element({ at: ALL, z: '50' })]), false)
  assert.equal(covered(lines, [element({ at: ALL, z: '51', after: false })]), false)
})

test('a window over the one the lines are in covers them', () => {
  const lines = element({ at: PHONE, z: '51' })
  assert.equal(covered(lines, [element({ at: ALL, z: '52' })]), true)
  assert.equal(covered(lines, [element({ at: ALL, z: '51' })]), true)
  assert.equal(covered(lines, [element({ at: ALL, modal: true })]), true)
})

test('a strip of the lines past a window counts as covered only when the window blocks the page', () => {
  const lines = element({ at: PHONE, z: '51' })
  const short = { at: box(0, 0, 390, 700), z: '52' }
  assert.equal(covered(lines, [element({ ...short, modal: true })]), true)
  assert.equal(covered(lines, [element(short)]), false)
})

test('only the part of the lines inside the page counts', () => {
  assert.equal(covered(element({ at: box(0, 60, 390, 1200) }), [element({ at: ALL })]), true)
})

test('a video on the full screen covers the lines unless they are in it', () => {
  const lines = element({ at: PHONE })
  page.fullscreenElement = element({ at: ALL })
  assert.equal(covered(lines), true)
  page.fullscreenElement = element({ at: ALL, holds: lines })
  assert.equal(covered(lines), false)
  page.fullscreenElement = null
})
