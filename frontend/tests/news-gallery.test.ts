import assert from 'node:assert/strict'
import { test } from 'node:test'

import { type Box, galleryBoxes, type Limits, PAGE, type Shape, shapeOf, TILES } from '../src/app/home/gallery-boxes.ts'

const GAP = 6
const px = (css: string, full: number, tall: number): number =>
  Number(
    new Function(`return ${css.replaceAll('100%', `${full}`).replaceAll('var(--gallery-gap)', `${GAP}`).replaceAll('var(--gallery-tall)', `${tall}`).replaceAll('0.1px', '0.1').replaceAll('min(', 'Math.min(').replaceAll('calc(', '(')}`)()
  )

interface Drawn {
  left: number
  row: number
  width: number
  height: number
}

function drawn(boxes: readonly Box[], full: number, tall: number): Drawn[] {
  const out: Drawn[] = []
  let left = 0
  let row = 0
  for (const box of boxes) {
    const width = px(box.width, full, tall)
    const after = box.marginRight ? px(box.marginRight, full, tall) : 0
    const at = left === 0 ? 0 : left + GAP
    if (left > 0 && at + width + after > full) {
      row += 1
      left = 0
    } else left = at
    out.push({ left, row, width, height: width / Number(box.aspectRatio) })
    left += width + after
  }
  return out
}

const shape = (width: number, height: number): Shape => ({ width, height })
const WIDE = shape(1600, 900)
const SQUARE = shape(500, 500)
const TALL = shape(1179, 2556)
const near = (a: number, b: number, by = 0.5) => Math.abs(a - b) <= by

test('rows of two, and an odd one alone under them', () => {
  const all = [WIDE, SQUARE, TALL, WIDE, WIDE]
  const rows = [[0], [0, 0], [0, 0, 1], [0, 0, 1, 1], [0, 0, 1, 1, 2]]
  for (const full of [326, 358, 640, 991.33])
    for (const tall of [144, 480, 640])
      rows.forEach((want, i) => {
        const spots = drawn(galleryBoxes(all.slice(0, i + 1)), full, tall)
        assert.deepEqual(
          spots.map((one) => one.row),
          want,
          `${i + 1} pictures in ${full} px, at most ${tall} high`
        )
      })
})

test('two in a row are as high as each other and fill the width', () => {
  for (const pair of [[WIDE, WIDE], [WIDE, SQUARE], [TALL, WIDE], [TALL, SQUARE]]) {
    const [a, b] = drawn(galleryBoxes(pair), 640, 640) as [Drawn, Drawn]
    assert.ok(near(a.height, b.height, 0.01))
    assert.ok(near(b.left + b.width, 640), `${b.left + b.width}`)
    assert.ok(near(b.left - a.width, GAP, 0.01))
  }
})

test('a box has the shape of its picture, so nothing is cut or stretched', () => {
  for (const picture of [WIDE, SQUARE, TALL, shape(1000, 340)]) {
    assert.ok(near(Number(galleryBoxes([picture])[0]?.aspectRatio), shapeOf(picture), 1e-4))
    assert.ok(near(Number(galleryBoxes([picture, WIDE])[0]?.aspectRatio), shapeOf(picture), 1e-4))
  }
})

test('one alone is as wide as the words, a tall one stops at the limit', () => {
  const [wide] = drawn(galleryBoxes([WIDE]), 640, 640) as [Drawn]
  assert.deepEqual([wide.left, wide.width], [0, 640])
  const [tall] = drawn(galleryBoxes([TALL]), 640, 640) as [Drawn]
  assert.ok(near(tall.height, 640) && near(tall.width, 640 * shapeOf(TALL)) && tall.left === 0)
})

test('two tall ones stop at the limit and the next one stays under them', () => {
  const spots = drawn(galleryBoxes([TALL, TALL, TALL, SQUARE]), 1000, 480)
  assert.deepEqual(
    spots.map((one) => one.row),
    [0, 0, 1, 1]
  )
  assert.ok(spots.every((one) => one.height <= 480.01))
})

test('a very tall one beside a very wide one is still seen', () => {
  for (const full of [358, 640]) {
    const [a, b] = drawn(galleryBoxes([shape(300, 3000), shape(6000, 500)]), full, 640) as [Drawn, Drawn]
    assert.ok(a.width >= (full - GAP) / 6 - 0.1, `${a.width} of ${full}`)
    assert.ok(b.height >= full / 4, `${b.height} of ${full}`)
    assert.ok(near(a.height, b.height, 0.01))
  }
})

test('a size that is not one counts as a square', () => {
  for (const bad of [shape(0, 0), shape(10, 0), shape(Number.NaN, 4), shape(-4, 3)]) assert.equal(shapeOf(bad), 1)
  assert.deepEqual(galleryBoxes([]), [])
})

test('the tiles of the admin keep room for their buttons', () => {
  const least = (limits: Limits, full: number, tall: number) =>
    Math.min(...drawn(galleryBoxes([shape(100, 4000), shape(4000, 100), TALL, WIDE, shape(100, 4000)], limits), full, tall).map((one) => one.width))
  assert.ok(least(TILES, 326, 160) >= 96)
  assert.ok(least(TILES, 990, 144) >= 96)
  assert.ok(least(PAGE, 326, 160) < 96)
})
