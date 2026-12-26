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

type Cut = <T>(items: T[], value: (item: T) => number, w: number, h: number, gap: number) => Rect<T>[]

const squared: Cut = (items, value, w, h) => squarify(items, value, 0, 0, w, h)

const halvedBy = (lean: number): Cut => <T>(items: T[], value: (item: T) => number, w: number, h: number, gap: number) => {
  const nodes = items.map((item) => ({ item, v: value(item) })).sort((p, q) => q.v - p.v)
  const out: Rect<T>[] = []
  const lay = (row: typeof nodes, x: number, y: number, rw: number, rh: number) => {
    if (row.length < 2) {
      for (const { item } of row) out.push({ item, x, y, w: rw, h: rh })
      return
    }
    const total = row.reduce((sum, node) => sum + node.v, 0)
    let before = 0
    let at = 1
    let first = row[0]!.v
    for (let i = 0; i < row.length - 1; i++) {
      before += row[i]!.v
      if (i && Math.abs(before - total / 2) >= Math.abs(first - total / 2)) continue
      at = i + 1
      first = before
    }
    const across = rw * lean >= rh
    const cut = Math.round(((across ? rw : rh) - gap * 2) * (first / total)) + gap
    lay(row.slice(0, at), x, y, across ? cut : rw, across ? rh : cut)
    lay(row.slice(at), across ? x + cut : x, across ? y : y + cut, across ? rw - cut : rw, across ? rh : rh - cut)
  }
  lay(nodes, 0, 0, w, h)
  return out
}

const halved = halvedBy(1)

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
  floor: (w: number, count: number) => number
  cut: Cut
  rim: number
  wide: (board: Tile) => number
  named: (name: string, w: number, count: number) => number
  weighs: (groups: Listed[]) => ((board: Tile) => number)[]
  prefers: (placed: Placed[]) => boolean
  ranked: boolean
}

const DESK: Frame = {
  label: LABEL,
  edge: EDGE,
  tap: TAP,
  tallest: TALLEST,
  keepAll: false,
  floor,
  cut: squared,
  rim: 0,
  wide,
  named: () => 0,
  weighs: () => Array.from({ length: (MOST - LEAST) / STEP + 1 }, (_, at) => (board) => weight(board.threads, LEAST + at * STEP)),
  prefers: () => true,
  ranked: false
}

export const PHONE_GAP = 4
export const PHONE_TILE_GAP = 2
export const PHONE_HEIGHT = 428
export const PHONE_ROOMY = 16
const PHONE_MORE = 26

export const PHONE: Frame = {
  label: 16,
  edge: 8,
  tap: TAP + PHONE_TILE_GAP,
  tallest: 12,
  keepAll: true,
  floor: (_, count) => PHONE_HEIGHT + Math.max(0, count - PHONE_ROOMY) * PHONE_MORE + PHONE_GAP,
  cut: halved,
  rim: 0.35,
  wide: (board) => Math.max(TAP, slugWidth(board.slug, 10) + TIGHT, compactCount(board.threads).length * COUNT_CH * 16 + 18) + PHONE_TILE_GAP,
  named: (name, w, count) => Math.min(w, nameRoom(count > PHONE_ROOMY ? name.slice(0, NAME_WHOLE) : name)),
  weighs: (groups) => {
    const most = mostOf(groups.flatMap((group) => group.boards))
    return [Math.min(PULLS[0]!, 1.25 * Math.sqrt(most)), ...PULLS].map((pull) => (board) => 1 + pull * Math.sqrt(board.threads / most))
  },
  prefers: (placed) => {
    const boxes = placed.flatMap((group) => group.boards)
    const most = mostOf(boxes.map((box) => box.item))
    return boxes.every((box) => !busy(box.item, most) || roomy(box))
  },
  ranked: true
}

const TIGHT = 8
export const NAME_WHOLE = 13
const PULLS = [4, 3, 2.5, 2.1, 1.8, 1.5, 1.25, 1, 0.8, 0.6, 0.4, 0.2, 0.05]
const EVEN_PULLS = [3, 1.8, 1, 0.5, 0.2]
const BUSY = 1 / 5
const ROUNDS = 6
const ROW = 90 + PHONE_TILE_GAP

function nameRoom(name: string): number {
  return name.length * COUNT_CH * 10 + 19
}

function mostOf(boards: readonly Tile[]): number {
  return Math.max(1, ...boards.map((board) => board.threads))
}

function busy(board: Tile, most: number): boolean {
  return board.threads > 0 && board.threads >= most * BUSY
}

function drawn(box: Box): number {
  return (box.w - PHONE_TILE_GAP) * (box.h - PHONE_TILE_GAP)
}

function ranks(placed: Placed[]): boolean {
  const boxes = placed.flatMap((group) => group.boards).sort((a, b) => a.item.threads - b.item.threads)
  const most = boxes.at(-1)?.item.threads ?? 0
  let quieter = 0
  let largest = 0
  for (const box of boxes) {
    const { threads } = box.item
    if (!threads) continue
    for (; boxes[quieter]!.item.threads * 2 <= threads; quieter++) largest = Math.max(largest, drawn(boxes[quieter]!))
    if (drawn(box) < largest || (threads === most && !roomy(box))) return false
  }
  return true
}

function roomy(box: Rect<Tile>): boolean {
  const count = compactCount(box.item.threads).length * COUNT_CH * 20 + 44
  return box.h - PHONE_TILE_GAP >= 90 && box.w - PHONE_TILE_GAP >= Math.max(84, count)
}

export function bigTiles(placed: Placed[]): Set<string> {
  return new Set(placed.flatMap((group) => group.boards.filter((box) => box.item.threads > 0 && roomy(box)).map((box) => box.item.slug)))
}

function slugWidth(slug: string, size: number): number {
  return (slug.length + 2) * COUNT_CH * size
}

export type SlugSize = 13 | 11 | 10

export function slugSize(w: number, slug: string): SlugSize {
  if (w >= 72 && slugWidth(slug, 13) + 15 <= w) return 13
  return w >= 62 && slugWidth(slug, 11) + 15 <= w ? 11 : 10
}

function lay(groups: Listed[], w: number, h: number, weigh: (board: Tile) => number, frame: Frame): Placed[] {
  const sized = groups.map((group) => ({ ...group, v: group.boards.reduce((sum, board) => sum + weigh(board), frame.rim) }))
  return frame.cut(sized, (group) => group.v, w, h, PHONE_GAP).map(({ item, ...rect }) => ({
    ...rect,
    name: item.name,
    boards: frame.cut(item.boards, weigh, rect.w - frame.edge, rect.h - frame.edge - frame.label, PHONE_TILE_GAP)
  }))
}

function fits(placed: Placed[], w: number, frame: Frame): boolean {
  const count = countOf(placed)
  return placed.every((group) => group.w >= frame.named(group.name, w, count) && group.boards.every((box) => box.h >= frame.tap && box.w >= frame.wide(box.item)))
}

function whole(placed: Placed[], groups: Listed[]): boolean {
  return placed.length === groups.length && placed.every((group) => group.boards.length === groups.find((listed) => listed.name === group.name)?.boards.length)
}

function evened(groups: Listed[], w: number, h: number, weigh: (board: Tile) => number, frame: Frame, take: (placed: Placed[]) => boolean): Placed[] | null {
  const share = new Map(groups.flatMap((group) => group.boards.map((board) => [board.slug, weigh(board)] as const)))
  const wanted = (boards: readonly Tile[]) => boards.reduce((sum, board) => sum + share.get(board.slug)!, 0)
  const all = wanted(groups.flatMap((group) => group.boards))
  const tile = new Map(share)
  const outer = new Map(groups.map((group) => [group.name, wanted(group.boards)]))
  for (let round = 0; round < ROUNDS; round++) {
    const placed = frame.cut(groups, (group) => outer.get(group.name)!, w, h, PHONE_GAP).map(({ item, ...rect }) => ({
      ...rect,
      name: item.name,
      boards: frame.cut(item.boards, (board) => tile.get(board.slug)!, rect.w - frame.edge, rect.h - frame.edge - frame.label, PHONE_TILE_GAP)
    }))
    if (!whole(placed, groups)) return null
    if (take(placed)) return placed
    const areas = placed.map((group) => group.boards.reduce((sum, box) => sum + drawn(box), 0))
    const total = areas.reduce((sum, area) => sum + area, 0)
    placed.forEach((group, at) => {
      const own = wanted(group.boards.map((box) => box.item))
      outer.set(group.name, (outer.get(group.name)! * (own / all)) / (areas[at]! / total))
      for (const box of group.boards) tile.set(box.item.slug, (tile.get(box.item.slug)! * (share.get(box.item.slug)! / own)) / (drawn(box) / areas[at]!))
    })
  }
  return null
}

function stacked(groups: Listed[], w: number, frame: Frame): { h: number; groups: Placed[] } {
  let y = 0
  const placed = groups.map((group) => {
    const h = group.boards.length * ROW + frame.edge + frame.label
    const boards = group.boards.map((item, at) => ({ item, x: 0, y: at * ROW, w: w - frame.edge, h: ROW }))
    const box = { x: 0, y, w, h, name: group.name, boards }
    y += h
    return box
  })
  return { h: y, groups: placed }
}

function countOf(groups: readonly { boards: readonly unknown[] }[]): number {
  return groups.reduce((sum, group) => sum + group.boards.length, 0)
}

function ranked(groups: Listed[], w: number, frame: Frame): { h: number; groups: Placed[] } {
  const last = stacked(groups, w, frame)
  const most = mostOf(groups.flatMap((group) => group.boards))
  const good = (placed: Placed[]) => fits(placed, w, frame) && ranks(placed)
  for (let h = frame.floor(w, countOf(groups)); h < last.h; h += STEP * 3) {
    let second: Placed[] | null = null
    for (const pull of EVEN_PULLS) {
      const placed = evened(groups, w, h, (board) => 1 + pull * Math.sqrt(board.threads / most), frame, good)
      if (!placed) continue
      if (frame.prefers(placed)) return { h, groups: placed }
      second ??= placed
    }
    if (second) return { h, groups: second }
  }
  return last
}

export function fit(groups: Listed[], w: number, frame: Frame = DESK): { h: number; groups: Placed[] } {
  const laid = firstFit(groups, w, frame)
  if (!frame.ranked || (whole(laid.groups, groups) && fits(laid.groups, w, frame) && ranks(laid.groups))) return laid
  return ranked(groups, w, frame)
}

function firstFit(groups: Listed[], w: number, frame: Frame): { h: number; groups: Placed[] } {
  const weighs = frame.weighs(groups)
  const count = countOf(groups)
  const lowest = frame.floor(w, count)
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

const LOWER_PULLS = [...PULLS, 0]
const LIFTS = [1.3, 1.6, 2, 2.5, 3, 3.6, 4.5, 6]
const LIFTED = [1, 2, 3]
const RIMS = [0, 0.35, 0.8, 1.5, 2.5]
const LOWER_CUTS = [halved, halvedBy(0.6), halvedBy(1.6)]
const LOWER_STEP = 8
const LOWER_TRIES = 5
const LOWEST = 120

function lowerWeighs(boards: readonly Tile[]): ((board: Tile) => number)[] {
  const most = mostOf(boards)
  const live = boards.filter((board) => board.threads > 0).sort((a, b) => b.threads - a.threads)
  const lifted = LIFTED.map((count) => new Set(live.filter((board, at) => at < count || board.threads === most).map((board) => board.slug)))
  return [
    ...LOWER_PULLS.map((pull) => (board: Tile) => 1 + pull * Math.sqrt(board.threads / most)),
    ...lifted.flatMap((slugs) => LIFTS.map((lift) => (board: Tile) => (slugs.has(board.slug) ? lift : 1)))
  ]
}

function lowerFaults(placed: Placed[]): number {
  const boxes = placed.flatMap((group) => group.boards).filter((box) => box.item.threads > 0)
  const most = mostOf(boxes.map((box) => box.item))
  const plain = boxes.filter((box) => !roomy(box))
  if (boxes.length > 0 && plain.length === boxes.length) return Infinity
  const loudest = plain.some((box) => box.item.threads === most) ? 10_000 : 0
  return loudest + (ranks(placed) ? 0 : 1_000) + plain.filter((box) => busy(box.item, most)).length * 30 + plain.length
}

export function fitUnder(groups: Listed[], w: number, room: number): { h: number; groups: Placed[] } | null {
  const laid = fit(groups, w, PHONE)
  if (laid.h <= room) return laid
  const weighs = lowerWeighs(groups.flatMap((group) => group.boards))
  let best: { h: number; groups: Placed[] } | null = null
  let least = Infinity
  for (let at = 0; at < LOWER_TRIES * LOWER_CUTS.length && least >= 1_000; at++) {
    const h = Math.floor(room) - Math.floor(at / LOWER_CUTS.length) * LOWER_STEP
    if (h < LOWEST) break
    const cut = LOWER_CUTS[at % LOWER_CUTS.length]!
    for (const rim of RIMS) {
      for (const weigh of weighs) {
        const placed = lay(groups, w, h, weigh, { ...PHONE, cut, rim })
        if (!whole(placed, groups) || !fits(placed, w, PHONE)) continue
        const faults = lowerFaults(placed)
        if (faults >= least) continue
        least = faults
        best = { h, groups: placed }
      }
    }
  }
  return best
}
