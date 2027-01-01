import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

const { bandAt, layoutOf, manualVariant, sideList, sideSizes, sideTitle } = await import('../src/app/board/side-shape.ts')
const { fillCount } = await import('../src/app/board/bone-fill.ts')
const { tileCols, TILE } = await import('../src/app/board/shapes.ts')

const at = (width: number, list: string | null = null) => layoutOf(manualVariant(list), bandAt(width))
const count = (width: number, room: number, threads: number | null = null, list: string | null = null) => fillCount(room, sideSizes(at(width, list), width), threads).count

test('the placeholders take the shape of the list at every width', () => {
  assert.deepEqual(at(200), { variant: 'a', cols: 2 })
  assert.deepEqual(at(290), { variant: 'e', cols: 2 })
  assert.deepEqual(at(360), { variant: 'f', cols: 2 })
  assert.deepEqual(at(470), { variant: 'f', cols: 3 })
  assert.match(sideList(at(360)), /grid-cols-2/)
  assert.match(sideList(at(470)), /grid-cols-3/)
  assert.doesNotMatch(sideList(at(290)), /grid/)
})

test('the address can ask for one shape at any width', () => {
  for (const list of ['a', 'b', 'c', 'd', 'e', 'f']) for (const width of [200, 290, 360, 470]) assert.equal(at(width, list).variant, list)
  assert.deepEqual(at(200, 'f'), { variant: 'f', cols: 2 })
  assert.deepEqual(at(470, 'f'), { variant: 'f', cols: 3 })
  assert.deepEqual(at(290, 'x'), at(290))
})

test('the placeholders fill the list and go no further', () => {
  for (const list of [null, 'a', 'b', 'c', 'd', 'e', 'f'])
    for (const width of [200, 290, 360, 470]) {
      const sizes = sideSizes(at(width, list), width)
      const filled = fillCount(776, sizes)
      assert.equal(filled.count % sizes.cols, 0)
      let high = 0
      for (let i = 0; i < filled.count - sizes.cols; i += sizes.cols) high += Math.max(...Array.from({ length: sizes.cols }, (_, n) => sizes.tall(i + n))) + sizes.gap
      assert.ok(high < 776, `${list} at ${width} has a row too many`)
    }
  assert.equal(count(290, 776), 4)
  assert.equal(count(360, 776), 8)
  assert.equal(count(470, 776), 15)
})

test('a board with few threads has no more placeholders than threads', () => {
  assert.equal(count(290, 776, 2), 2)
  assert.equal(count(470, 776, 4), 4)
  assert.equal(count(290, 776, 0), 0)
  assert.equal(count(290, 776, 90), count(290, 776))
  assert.deepEqual(fillCount(100, { cols: 1, gap: 0, tall: () => 30 }, 2), { count: 2, over: false })
  assert.equal(fillCount(1e9, { cols: 1, gap: 0, tall: () => 0 }).count, 200)
})

test('a part of the titles has two lines, the same ones at every draw', () => {
  const lines = Array.from({ length: 12 }, (_, i) => sideTitle('e', i).length)
  assert.ok(lines.includes(1) && lines.includes(2) && !lines.some((n) => n > 2))
  assert.deepEqual(lines, Array.from({ length: 12 }, (_, i) => sideTitle('e', i).length))
  assert.ok(Array.from({ length: 12 }, (_, i) => sideTitle('b', i).length).every((n) => n === 1))
})

test('the catalog placeholder has as many columns as the catalog', () => {
  assert.deepEqual([390, 420, 1023, 1024, 1440].map(tileCols), [2, 3, 3, 6, 6])
  assert.equal(fillCount(820, { ...TILE, cols: 6 }).count, 24)
})
