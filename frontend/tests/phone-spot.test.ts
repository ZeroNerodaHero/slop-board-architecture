import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

const { firstBelow, lookOf, placeOf, spotAt, spotTop } = await import('../src/app/board/phone-spot.ts')

const page = (scrollTop: number, heights: number[], padding = 0) => {
  let top = 50 + padding - scrollTop
  const children = heights.map((height) => {
    const rect = { top, bottom: top + height }
    top += height
    return { getBoundingClientRect: () => rect }
  })
  Object.assign(globalThis, { getComputedStyle: () => ({ paddingTop: `${padding}px` }) })
  return { box: { scrollTop, getBoundingClientRect: () => ({ top: 50 }) } as HTMLElement, list: { children } as unknown as Element }
}
const shown = (look: string, slugs = ['a', 'b', 'c', 'd'], sort = 'bump') => ({ look, slugs, sort })

test('the first row that is still seen', () => {
  const ends = [10, 20, 20, 30]
  assert.deepEqual([0, 10, 19, 20, 30].map((edge) => firstBelow(4, (at) => ends[at]!, edge)), [0, 1, 1, 3, 4])
  assert.equal(firstBelow(0, () => 0, 5), 0)
})

test('the same display keeps the exact place, another one keeps the thread at the top', () => {
  const rows = page(130, [88, 88, 88, 88])
  const spot = spotAt(rows.box, rows.list, shown('rows'))
  assert.deepEqual(spot, { top: 130, slug: 'b', look: 'rows', sort: 'bump' })
  assert.equal(spotTop(spot, rows.box, rows.list, [], shown('rows')), 130)
  const cards = page(130, [400, 400, 400, 400], 10)
  assert.equal(spotTop(spot, cards.box, cards.list, [], shown('cards')), 400)
})

test('the top stays the top, and a new sort starts there', () => {
  const { box, list } = page(0, [400, 400])
  assert.equal(spotTop({ top: 0, slug: 'a', look: 'rows', sort: 'bump' }, box, list, [], shown('cards')), 0)
  assert.equal(spotTop({ top: 900, slug: 'd', look: 'rows', sort: 'bump' }, box, list, [], shown('rows', undefined, 'new')), 0)
})

test('a hidden thread gives its place to the next one', () => {
  assert.equal(placeOf('b', ['a', 'c', 'd'], ['a', 'b', 'c', 'd']), 1)
  assert.equal(placeOf('b', ['a', 'd'], ['a', 'b', 'c', 'd']), 1)
  assert.equal(placeOf('d', ['a'], ['a', 'b', 'c', 'd']), -1)
  assert.equal(placeOf(null, ['a'], []), -1)
})

test('a look is another one after a change of display, width or words, and stays short', () => {
  const looks = [lookOf('rows', 390, []), lookOf('cards', 390, []), lookOf('cards', 375, []), lookOf('rows', 390, ['spoiler']), lookOf('rows', 390, ['spoiler', 'ending']), lookOf('cards', 390, ['spoiler'])]
  assert.equal(new Set(looks).size, looks.length)
  assert.equal(lookOf('rows', 390, ['spoiler']), lookOf('rows', 667, ['spoiler']))
  assert.deepEqual(
    looks.map((look) => look.length),
    [9, 14, 14, 9, 9, 14]
  )
})
