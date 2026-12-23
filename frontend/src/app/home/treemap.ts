import type { Board } from '@/contracts/model'

export type Tile = Pick<Board, 'slug' | 'hue' | 'threads' | 'category'>
import { compactCount, counted } from '@/utils/count'

export type Box = { x: number; y: number; w: number; h: number }

export type Rect<T> = Box & { item: T }

export type Listed = { name: string; boards: Tile[] }

export type Placed = Box & { name: string; boards: Rect<Tile>[] }

export const W = 400
export const UNFILED = 'other'

export function grouped(boards: readonly Tile[]): Listed[] {
  const groups = new Map<string, Tile[]>()
  for (const board of boards) {
    const name = board.category?.trim() || UNFILED
    groups.set(name, [...(groups.get(name) ?? []), board])
  }
  return [...groups].map(([name, listed]) => ({ name, boards: listed }))
}
export function keptTiles(held: Tile[], next: Tile[]): Tile[] {
  const slugs = new Set(held.map((board) => board.slug))
  return held.length === next.length && next.every((board) => slugs.has(board.slug)) ? held : next
}

export const LABEL = 14
export const EDGE = 4
export const TAP = 44
export const COUNT_CH = 0.6
const STEP = 4
const TALLEST = 3

export const LEAST = 20
const MOST = 60

export function weight(threads: number, least = LEAST): number {
  return Math.max(threads, least)
}

export function squarify<T>(items: T[], value: (item: T) => number, x: number, y: number, w: number, h: number): Rect<T>[] {
  const total = items.reduce((sum, item) => sum + value(item), 0)
  if (!total || w <= 0 || h <= 0) return []
  const scale = (w * h) / total
  const nodes = items.map((item) => ({ item, area: value(item) * scale })).sort((p, q) => q.area - p.area)
  const out: Rect<T>[] = []
  let rx = x
  let ry = y
  let rw = w
  let rh = h
  let row: typeof nodes = []
  const sum = (r: typeof nodes) => r.reduce((acc, n) => acc + n.area, 0)
  const worst = (r: typeof nodes, side: number) => {
    const area = sum(r)
    const most = Math.max(...r.map((n) => n.area))
    const least = Math.min(...r.map((n) => n.area))
    return Math.max((side * side * most) / (area * area), (area * area) / (side * side * least))
  }
  const lay = (r: typeof nodes) => {
    const area = sum(r)
    if (rw >= rh) {
      const cw = area / rh
      let cy = ry
      for (const n of r) {
        const ch = n.area / cw
        out.push({ item: n.item, x: rx, y: cy, w: cw, h: ch })
        cy += ch
      }
      rx += cw
      rw -= cw
    } else {
      const ch = area / rw
      let cx = rx
      for (const n of r) {
        const cw = n.area / ch
        out.push({ item: n.item, x: cx, y: ry, w: cw, h: ch })
        cx += cw
      }
      ry += ch
      rh -= ch
    }
  }
  for (const n of nodes) {
    const side = Math.min(rw, rh)
    if (row.length && worst(row, side) < worst([...row, n], side)) {
      lay(row)
      row = []
    }
    row.push(n)
  }
  if (row.length) lay(row)
  return out
}

export function wide(board: Tile): number {
  const slug = `/${board.slug}/`.length * COUNT_CH * 11 + 12
  const threads = counted(board.threads, 'thread', 'threads').length * COUNT_CH * 10 + 12
  return Math.max(TAP, slug, threads)
}

export type Label = { short: boolean; pad: number; slug: number; number: number; count: string; unit: string | null }

const PAD = 12
const DIGIT = 0.64
const GAP = 6
const SLUG_SIZES = [13, 12, 11]
const NUMBER_SIZES = [40, 30, 24, 22, 20, 18, 16]

export function label(w: number, h: number, slug: string, threads: number): Label {
  const chars = slug.length + 2
  const slugSize = SLUG_SIZES.find((size) => chars * COUNT_CH * size + PAD * 2 <= w) ?? SLUG_SIZES[SLUG_SIZES.length - 1]!
  const slugWidth = chars * COUNT_CH * slugSize
  const pad = Math.max(6, Math.min(PAD, Math.floor((w - slugWidth) / 2)))
  const count = threads < 1000 ? String(threads) : compactCount(threads)
  const word = threads === 1 ? 'thread' : 'threads'
  const numberWidth = (size: number) => count.length * DIGIT * size
  const unitWidth = word.length * COUNT_CH * 10
  const base = { pad, slug: slugSize, count }
  if (h >= 60) {
    const narrow = w < 110
    const area = w * h
    const top = narrow ? 24 : area > 20000 ? 40 : area > 13000 ? 30 : 22
    for (const unit of narrow ? [false] : [true, false]) {
      for (const size of NUMBER_SIZES.filter((size) => size <= top)) {
        const tall = 10 + size + (unit ? 14 : 0) + GAP + slugSize + 11
        const wide = Math.max(numberWidth(size), unit ? unitWidth : 0) + PAD * 2
        if (tall <= h && wide <= w) return { ...base, short: false, number: size, unit: unit ? word : null }
      }
    }
  }
  for (const unit of [true, false]) {
    for (const size of [20, 16]) {
      if (slugWidth + pad + GAP + (unit ? unitWidth + 5 : 0) + numberWidth(size) + PAD <= w) return { ...base, short: true, number: size, unit: unit ? word : null }
    }
  }
  return { ...base, short: true, number: 0, unit: null }
}

export function floor(w: number): number {
  return Math.round(w * Math.min(1.05, Math.max(0.6, 0.6 + (W - w) / 100)))
}

export type Frame = {
  label: number
  edge: number
  tap: number
  tallest: number
  keepAll: boolean
  floor: (w: number) => number
  wide: (board: Tile) => number
  named: (name: string, w: number) => number
  weighs: (groups: Listed[]) => ((board: Tile) => number)[]
  prefers: (placed: Placed[]) => boolean
}

const DESK: Frame = {
  label: LABEL,
  edge: EDGE,
  tap: TAP,
  tallest: TALLEST,
  keepAll: false,
  floor,
  wide,
  named: () => 0,
  weighs: () => Array.from({ length: (MOST - LEAST) / STEP + 1 }, (_, at) => (board) => weight(board.threads, LEAST + at * STEP)),
  prefers: () => true
}

export const PHONE_GAP = 4
export const PHONE_TILE_GAP = 2
export const PHONE_HEIGHT = 402

export const PHONE: Frame = {
  label: 16,
  edge: 8,
  tap: 50 + PHONE_TILE_GAP,
  tallest: 12,
  keepAll: true,
  floor: () => PHONE_HEIGHT + PHONE_GAP,
  wide: (board) => Math.max(TAP, (board.slug.length + 2) * COUNT_CH * 11 + 16, compactCount(board.threads).length * COUNT_CH * 20 + 18) + PHONE_TILE_GAP,
  named: (name, w) => Math.min(w / 2, name.length * COUNT_CH * 10 + 19),
  weighs: (groups) => {
    const most = mostOf(groups.flatMap((group) => group.boards))
    return PULLS.map((pull) => (board) => 1 + pull * Math.sqrt(board.threads / most))
  },
  prefers: (placed) => {
    const boxes = placed.flatMap((group) => group.boards)
    const most = mostOf(boxes.map((box) => box.item))
    return boxes.every((box) => !busy(box.item, most) || roomy(box))
  }
}

const PULLS = [4, 3, 2.5, 2.1, 1.8, 1.5, 1.25, 1, 0.8, 0.6, 0.4, 0.2, 0.05]
const BUSY = 1 / 5

function mostOf(boards: readonly Tile[]): number {
  return Math.max(1, ...boards.map((board) => board.threads))
}

function busy(board: Tile, most: number): boolean {
  return board.threads > 0 && board.threads >= most * BUSY
}

function roomy(box: Rect<Tile>): boolean {
  const count = compactCount(box.item.threads).length * COUNT_CH * 30 + 18
  return box.h - PHONE_TILE_GAP >= 90 && box.w - PHONE_TILE_GAP >= Math.max(88, count)
}

export function bigTiles(placed: Placed[]): Set<string> {
  const boxes = placed.flatMap((group) => group.boards)
  const most = mostOf(boxes.map((box) => box.item))
  const loud = boxes.filter((box) => busy(box.item, most))
  const cramped = Math.max(0, ...loud.filter((box) => !roomy(box)).map((box) => box.item.threads))
  return new Set(loud.filter((box) => roomy(box) && box.item.threads >= cramped).map((box) => box.item.slug))
}

export function slugSize(w: number, slug: string): number {
  return (slug.length + 2) * COUNT_CH * 13 + 16 <= w ? 13 : 11
}

function lay(groups: Listed[], w: number, h: number, weigh: (board: Tile) => number, frame: Frame): Placed[] {
  const sized = groups.map((group) => ({ ...group, v: group.boards.reduce((sum, board) => sum + weigh(board), 0) }))
  return squarify(sized, (group) => group.v, 0, 0, w, h).map(({ item, ...rect }) => ({
    ...rect,
    name: item.name,
    boards: squarify(item.boards, weigh, 0, 0, rect.w - frame.edge, rect.h - frame.edge - frame.label)
  }))
}

function fits(placed: Placed[], w: number, frame: Frame): boolean {
  return placed.every((group) => group.w >= frame.named(group.name, w) && group.boards.every((box) => box.h >= frame.tap && box.w >= frame.wide(box.item)))
}

export function fit(groups: Listed[], w: number, frame: Frame = DESK): { h: number; groups: Placed[] } {
  const weighs = frame.weighs(groups)
  const lowest = frame.floor(w)
  const count = groups.reduce((sum, group) => sum + group.boards.length, 0)
  const lost = (tried: Placed[]) => frame.keepAll && tried.reduce((sum, group) => sum + group.boards.length, 0) < count
  for (let h = lowest; h <= w * frame.tallest; h += STEP) {
    let second: Placed[] | null = null
    for (const weigh of weighs) {
      const placed = lay(groups, w, h, weigh, frame)
      if (lost(placed) || !fits(placed, w, frame)) continue
      if (frame.prefers(placed)) return { h, groups: placed }
      second ??= placed
    }
    if (second) return { h, groups: second }
  }
  return { h: lowest, groups: lay(groups, w, lowest, weighs[0]!, frame) }
}
