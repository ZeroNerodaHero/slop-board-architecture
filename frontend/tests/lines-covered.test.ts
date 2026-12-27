import assert from 'node:assert/strict'
import { test } from 'node:test'

import { hides, linesCovered } from '../src/infra/lines-covered.ts'

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
const PHONE = box(0, 60, 390, 760)
const DESK = box(320, 200, 960, 700)

for (const [what, cover, lines, want] of [
  ['settings, the whole phone', box(0, 0, 390, 844), PHONE, true],
  ['the group drawer, nine tenths wide', box(39, 0, 390, 844), PHONE, true],
  ['the menu with its strip', box(0, 0, 390, 844), PHONE, true],
  ['the menu alone, without its strip', box(46.8, 0, 390, 844), PHONE, false],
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
  rows?: ReturnType<typeof box>[]
  rowsVisible?: string
  channel?: string
  empty?: boolean
}
const element = ({ at, z = 'auto', visibility = 'visible', modal = false, holds, after = true, rows = [], rowsVisible = 'visible', channel = 'general', empty = rows.length === 0 }: Fake) => ({
  parentElement: null,
  dataset: { channel },
  style: { zIndex: z, visibility },
  after,
  getBoundingClientRect: () => at,
  querySelectorAll: () => rows.map((row) => ({ style: { zIndex: 'auto', visibility: rowsVisible }, getBoundingClientRect: () => row })),
  querySelector: () => (empty ? {} : null),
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
  return linesCovered(() => lines as unknown as HTMLElement | null, 'general')
}
const ALL = box(0, 0, 390, 844)

test('a chat with no line drawn yet is not on the screen', () => {
  const rows = [box(8, 700, 382, 745)]
  assert.equal(covered(null), true)
  assert.equal(covered(element({ at: PHONE, empty: false })), true)
  assert.equal(covered(element({ at: PHONE, rows, rowsVisible: 'hidden' })), true)
  assert.equal(covered(element({ at: PHONE, rows })), false)
})

test('a chat drawn empty is on the screen', () => {
  assert.equal(covered(element({ at: PHONE, empty: true })), false)
  assert.equal(covered(element({ at: box(0, 900, 390, 1600), empty: true })), true)
})

test('the lines or the empty words of the chat before do not count for the next one', () => {
  assert.equal(covered(element({ at: PHONE, rows: [box(8, 700, 382, 745)], channel: 'memes' })), true)
  assert.equal(covered(element({ at: PHONE, empty: true, channel: 'memes' })), true)
})

test('a private chat is asked for its box alone, so lines not drawn yet are not covered', () => {
  const at = (el: Element_ | null) => linesCovered(() => el as unknown as HTMLElement | null)
  assert.equal(at(null), false)
  assert.equal(at(element({ at: PHONE, empty: false })), false)
  assert.equal(at(element({ at: box(0, 900, 390, 1600), empty: false })), true)
})

test('lines nothing lies over, and lines with no size, are not covered', () => {
  assert.equal(covered(element({ at: PHONE })), false)
  assert.equal(covered(element({ at: box(0, 0, 0, 0) }), [element({ at: ALL })]), false)
  assert.equal(covered(element({ at: box(0, 900, 0, 900) }), [element({ at: ALL })]), false)
})

test('lines wholly below the page are not on the screen, lines wholly above it change nothing', () => {
  assert.equal(covered(element({ at: box(0, 900, 390, 1600) })), true)
  assert.equal(covered(element({ at: box(0, 844, 390, 1600) })), true)
  assert.equal(covered(element({ at: box(0, 900, 390, 1600), rows: [box(8, 1000, 200, 1040)] })), true)
  assert.equal(covered(element({ at: box(0, 820, 390, 1600) })), false)
  assert.equal(covered(element({ at: box(0, -700, 390, 0) })), false)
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

test('a cover that ends in the empty room under the last line covers the lines', () => {
  const upTo = (bottom: number) => [element({ at: box(0, 0, 390, bottom) })]
  const rows = [box(8, 600, 200, 640), box(8, 700, 200, 745)]
  assert.equal(covered(element({ at: PHONE, rows }), upTo(746)), true)
  assert.equal(covered(element({ at: PHONE, rows }), upTo(740)), false)
  assert.equal(covered(element({ at: PHONE }), upTo(746)), false)
  assert.equal(covered(element({ at: PHONE, rows }), [element({ at: box(0, 650, 390, 844) })]), false)
})

test('a window that blocks the page covers the lines once the whole last line is under it', () => {
  const rows = [box(8, 600, 382, 640), box(8, 700, 382, 745)]
  const lines = element({ at: PHONE, rows })
  const sheet = (at: ReturnType<typeof box>, modal = true) => [element({ at, modal })]
  assert.equal(covered(lines, sheet(box(0, 650, 390, 844))), true)
  assert.equal(covered(lines, sheet(box(0, 650, 390, 844), false)), false)
  assert.equal(covered(lines, sheet(box(0, 720, 390, 844))), false)
  assert.equal(covered(lines, sheet(box(0, 60, 390, 500))), false)
  assert.equal(covered(lines, sheet(box(0, 60, 390, 660))), false)
  assert.equal(covered(lines, sheet(box(30, 650, 390, 844))), false)
  assert.equal(covered(lines, sheet(box(0, 650, 360, 844))), false)
  assert.equal(covered(element({ at: PHONE }), sheet(box(0, 650, 390, 844))), false)
  assert.equal(covered(element({ at: PHONE, rows, z: '51' }), [element({ at: box(0, 650, 390, 844), modal: true, visibility: 'hidden' })]), false)
})

test('only the part of the last line inside its box has to be under the window', () => {
  const lines = (top: number) => element({ at: PHONE, rows: [box(8, top, 382, top + 80)] })
  const sheet = [element({ at: box(0, 650, 390, 758), modal: true }), element({ at: box(0, 700, 390, 844), modal: true })]
  assert.equal(covered(lines(720), sheet), true)
  assert.equal(covered(lines(690), sheet.slice(1)), false)
  assert.equal(covered(lines(800), sheet), false)
})

test('a last line scrolled out of its box changes nothing', () => {
  const lines = (last: ReturnType<typeof box>) => element({ at: PHONE, rows: [last] })
  assert.equal(covered(lines(box(8, 900, 200, 940)), [element({ at: box(0, 0, 390, 750) })]), false)
  assert.equal(covered(lines(box(8, 900, 200, 940)), [element({ at: ALL })]), true)
  assert.equal(covered(lines(box(8, 10, 200, 40)), [element({ at: box(0, 0, 390, 750) })]), false)
})

test('a newest line below the page is not on the screen, one that shows is', () => {
  const lines = (top: number) => element({ at: box(0, 60, 390, 1200), rows: [box(8, 100, 200, 140), box(8, top, 200, top + 40)] })
  assert.equal(covered(lines(844)), true)
  assert.equal(covered(lines(820)), false)
})

test('a newest line not placed yet, still under the end of its box, counts where it will come to rest', () => {
  const lines = (bottom: number, tall: number, below = 0) => element({ at: box(0, 60, 390, bottom), rows: [box(8, 100, 200, 140), box(8, bottom + below, 200, bottom + below + tall)] })
  assert.equal(covered(lines(1200, 40)), true)
  assert.equal(covered(lines(1200, 40, 300)), true)
  assert.equal(covered(lines(1200, 356)), true)
  assert.equal(covered(lines(1200, 400)), false)
  assert.equal(covered(lines(844, 40)), false)
  assert.equal(covered(lines(760, 40)), false)
  assert.equal(covered(lines(760, 40, 300)), false)
  assert.equal(covered(lines(760, 40), [element({ at: box(0, 700, 390, 844), modal: true })]), true)
  assert.equal(covered(lines(760, 40), [element({ at: box(0, 730, 390, 844), modal: true })]), false)
})

test('a newest line above the page changes nothing', () => {
  const lines = element({ at: box(0, -500, 390, 300), rows: [box(8, -400, 200, -360)] })
  assert.equal(covered(lines), false)
  assert.equal(covered(lines, [element({ at: box(0, 0, 390, 100) })]), false)
})

test('a video on the full screen covers the lines unless they are in it', () => {
  const lines = element({ at: PHONE })
  page.fullscreenElement = element({ at: ALL })
  assert.equal(covered(lines), true)
  page.fullscreenElement = element({ at: ALL, holds: lines })
  assert.equal(covered(lines), false)
  page.fullscreenElement = null
})
