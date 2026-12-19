import type { Board } from '@/contracts/model'
import { counted } from '@/utils/count'

export type Box = { x: number; y: number; w: number; h: number }

export type Rect<T> = Box & { item: T }

export type Listed = { name: string; boards: Board[] }

export type Placed = Box & { name: string; boards: Rect<Board>[] }

export const W = 400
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

export function wide(board: Board): number {
  const slug = `/${board.slug}/`.length * COUNT_CH * 11 + 12
  const threads = counted(board.threads, 'thread', 'threads').length * COUNT_CH * 10 + 12
  return Math.max(TAP, slug, threads)
}

export function floor(w: number): number {
  return Math.round(w * Math.min(1.05, Math.max(0.6, 0.6 + (W - w) / 100)))
}

function lay(groups: Listed[], w: number, h: number, least: number): Placed[] {
  const sized = groups.map((group) => ({ ...group, v: group.boards.reduce((sum, board) => sum + weight(board.threads, least), 0) }))
  return squarify(sized, (group) => group.v, 0, 0, w, h).map(({ item, ...rect }) => ({
    ...rect,
    name: item.name,
    boards: squarify(item.boards, (board) => weight(board.threads, least), 0, 0, rect.w - EDGE, rect.h - EDGE - LABEL)
  }))
}

function fits(placed: Placed[]): boolean {
  return placed.every((group) => group.boards.every((box) => box.h >= TAP && box.w >= wide(box.item)))
}

export function fit(groups: Listed[], w: number): { h: number; groups: Placed[] } {
  let placed: Placed[] = []
  for (let h = floor(w); h <= w * TALLEST; h += STEP) {
    for (let least = LEAST; least <= MOST; least += STEP) {
      placed = lay(groups, w, h, least)
      if (fits(placed)) return { h, groups: placed }
    }
  }
  return { h: floor(w), groups: lay(groups, w, floor(w), LEAST) }
}
