import assert from 'node:assert/strict'
import { test } from 'node:test'

import { GAP_REM, type TileWidth, twoRowWidth } from '../src/app/board/attach-rows.ts'

const lengths = (css: string, root: number) => [...css.matchAll(/([\d.]+)px \+ ([\d.]+)rem/g)].map(([, px, rem]) => Number(px) + Number(rem) * root)

const valueOf = (css: string, root: number) => {
  const all = lengths(css, root)
  if (css.startsWith('calc(')) return all[0]
  return Math.min(...all.flatMap((_, i) => (i % 2 ? [] : [Math.max(all[i], all[i + 1])])))
}

const wrap = (widths: readonly number[], gap: number, room: number) => {
  const rows: number[] = []
  for (const width of widths) {
    const last = rows.at(-1)
    if (last !== undefined && last + gap + width <= room) rows[rows.length - 1] = last + gap + width
    else rows.push(width)
  }
  return rows
}

const picture = (px: number): TileWidth => ({ px, rem: 0 })

test('one tile needs its own width', () => {
  assert.equal(twoRowWidth([picture(360)]), 'calc(360.25px + 0rem)')
  assert.equal(twoRowWidth([{ px: 2, rem: 15 }]), 'calc(2.25px + 15rem)')
})

test('every way to share the tiles out is weighed, in their order', () => {
  assert.equal(twoRowWidth([picture(100), { px: 0, rem: 10 }, picture(300)]), 'min(max(100.25px + 0rem, 300.25px + 10.375rem), max(100.25px + 10.375rem, 300.25px + 0rem))')
})

test('wrapped at that width or any wider one there are two rows at most and none is cut', () => {
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (let i = 0; i < 3000; i += 1) {
    const root = [12.8, 16, 20, 24][i % 4]
    const tiles = Array.from({ length: 1 + Math.floor(random() * 12) }, () => (random() < 0.15 ? { px: 2, rem: 15 } : picture(75 + random() * 285)))
    const widths = tiles.map((tile) => tile.px + tile.rem * root)
    const least = valueOf(twoRowWidth(tiles), root)
    for (const room of [least, least + random() * 40, least + random() * 900]) {
      const rows = wrap(widths, GAP_REM * root, room)
      assert.ok(rows.length <= 2, `${rows.length} rows of ${widths} in ${room}`)
      assert.ok(Math.max(...rows) <= room)
    }
    if (tiles.length > 1) assert.equal(wrap(widths, GAP_REM * root, least).length, 2)
  }
})
