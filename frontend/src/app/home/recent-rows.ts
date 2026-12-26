import { fitRows, rowHeight, TIGHT_BELOW } from '@/app/home/fit-rows'

export const RECENT_GAP = 6
const ROWS = 2
const MOST_COLS = 5
const LEAST_COLS = 3
const LEAST_W = 62
const LEAST_GROUPS = 2
export const GROUPS_TITLE = 64

export function recentCols(width: number): number {
  return Math.min(MOST_COLS, Math.max(LEAST_COLS, Math.floor((width + RECENT_GAP) / (LEAST_W + RECENT_GAP))))
}

export function recentRows(count: number, cols: number, most = ROWS): number {
  return Math.min(most, Math.ceil(count / cols))
}

export function mostRows(free: number, tile: number, width: number): number {
  const tight = width < TIGHT_BELOW
  const left = free - ROWS * tile - (ROWS - 1) * RECENT_GAP - GROUPS_TITLE
  return left >= rowHeight(tight) && fitRows(left, tight) >= LEAST_GROUPS ? ROWS : 1
}
