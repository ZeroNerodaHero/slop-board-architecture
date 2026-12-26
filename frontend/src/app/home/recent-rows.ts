import { ROW_GAP, rowHeight, TIGHT_BELOW } from '@/app/home/fit-rows'

export const RECENT_GAP = 6
export const RECENT_ROWS = 2
export const TILE_REM = 4.5
const LEAST_TILE_REM = 2.25
const TAG_REM = 1.375
const LINE_REM = 0.875
const MOST_COLS = 5
const LEAST_COLS = 3
const LEAST_W = 62
const LEAST_GROUPS = 2
const ROUNDING = 2

export function recentCols(width: number): number {
  return Math.min(MOST_COLS, Math.max(LEAST_COLS, Math.floor((width + RECENT_GAP) / (LEAST_W + RECENT_GAP))))
}

export function tileRem(free: number, title: number, rem: number, width: number): number {
  const groups = title + LEAST_GROUPS * (rowHeight(width < TIGHT_BELOW) + ROW_GAP) - ROW_GAP
  const room = Math.floor((free - groups - ROUNDING - RECENT_GAP * (RECENT_ROWS - 1)) / RECENT_ROWS)
  return Math.min(TILE_REM, Math.max(LEAST_TILE_REM, room / rem))
}

export function quoteLines(tile: number): number {
  return Math.min(3, Math.floor((tile - TAG_REM) / LINE_REM))
}
