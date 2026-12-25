import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CARD_INK_SHARE, cardInk, cardInkShare } from '../src/infra/group-card-ink.ts'
import { contrast, DARK, PRESETS, READABLE } from '../src/infra/theme.ts'

const SWATCHES = ['#5865f2', '#f85149', '#3fb950', '#f2cc60', '#bc8cff', '#ff9f43', '#39d2c0', '#ff6bcb']
const HARD = ['#000000', '#ffffff', '#1a1040', '#808080', '#ffff00', '#0000ff', '#ff0000', '#00ff00']

test('the count and the rank read on the card in every theme', () => {
  for (const [name, palette] of Object.entries(PRESETS))
    for (const color of [...SWATCHES, ...HARD]) {
      const ink = cardInk(color, palette, cardInkShare(color, palette))
      for (const under of [palette.backgroundSecondary, palette.background]) assert.ok(contrast(ink, under) >= READABLE, `${name} ${color}`)
    }
})

test('the offered colours look as before in the default dark theme', () => {
  for (const color of SWATCHES) assert.equal(cardInkShare(color, DARK), CARD_INK_SHARE, color)
})

test('a colour that does not read keeps as much of itself as it can', () => {
  const share = cardInkShare('#1a1040', DARK)
  assert.ok(share > 0 && share < CARD_INK_SHARE)
})
