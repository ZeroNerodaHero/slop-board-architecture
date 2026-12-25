import { contrast, fromHex, type Palette, READABLE, type RGB, rgb } from './theme.ts'

export const CARD_INK_SHARE = 55
const STEP = 5

const toLinear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
const toByte = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255

function toOklab(color: RGB): RGB {
  const [r, g, b] = color.map(toLinear) as RGB
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

function fromOklab([L, a, b]: RGB): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return rgb(
    toByte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  )
}

export function cardInk(color: string, palette: Palette, share: number): RGB {
  const from = toOklab(fromHex(color))
  const to = toOklab(palette.textPrimary)
  return fromOklab(from.map((v, i) => (v * share + to[i]! * (100 - share)) / 100) as RGB)
}

export function cardInkShare(color: string, palette: Palette): number {
  const under = [palette.backgroundSecondary, palette.background]
  for (let share = CARD_INK_SHARE; share > 0; share -= STEP) {
    const ink = cardInk(color, palette, share)
    if (under.every((bg) => contrast(ink, bg) >= READABLE)) return share
  }
  return 0
}
