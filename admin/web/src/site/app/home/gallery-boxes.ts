export interface Shape {
  width: number
  height: number
}

export interface Box {
  width: string
  aspectRatio: string
  marginRight?: string
}

export interface Limits {
  pair: readonly [least: number, most: number]
  alone: readonly [least: number, most: number]
}

export const PAGE: Limits = { pair: [0.4, 3], alone: [0.15, 8] }
export const TILES: Limits = { pair: [0.75, 1.6], alone: [0.75, 1.6] }

const WIDEST_SHARE = 5
const PAIR = '(100% - var(--gallery-gap) - 0.1px)'

const round = (n: number) => String(Math.round(n * 1e5) / 1e5)
const within = (n: number, [least, most]: readonly [number, number]) => Math.min(most, Math.max(least, n))

export function shapeOf({ width, height }: Shape): number {
  const shape = width / height
  return shape > 0 && Number.isFinite(shape) ? shape : 1
}

function pairOf(a: Shape, b: Shape, limits: Limits): Box[] {
  const shapes = [a, b].map((one) => within(shapeOf(one), limits.pair))
  const least = Math.max(...shapes) / WIDEST_SHARE
  const boxes = shapes.map((one) => Math.max(one, least))
  const sum = boxes.reduce((all, one) => all + one, 0)
  const row = `min(${PAIR}, var(--gallery-tall) * ${round(sum)})`
  const widths = boxes.map((one) => `calc(${row} * ${round(one / sum)})`)
  return boxes.map((one, i) => ({
    width: widths[i] ?? '',
    aspectRatio: round(one),
    ...(i === 1 ? { marginRight: `calc(${PAIR} - ${row})` } : {})
  }))
}

function aloneOf(one: Shape, limits: Limits): Box {
  const shape = within(shapeOf(one), limits.alone)
  return { width: `min(100%, var(--gallery-tall) * ${round(shape)})`, aspectRatio: round(shape) }
}

export function galleryBoxes(pictures: readonly Shape[], limits: Limits = PAGE): Box[] {
  return pictures.flatMap((one, i) => {
    if (i % 2) return []
    const next = pictures[i + 1]
    return next ? pairOf(one, next, limits) : [aloneOf(one, limits)]
  })
}
