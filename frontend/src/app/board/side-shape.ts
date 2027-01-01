import type { BoneSizes } from '@/app/board/bone-fill'

export type ListVariant = 'a' | 'b' | 'c' | 'd' | 'e' | 'f'
export type Band = 'a' | 'e' | 'f2' | 'f3'
export interface SideLayout {
  variant: ListVariant
  cols: 2 | 3
}

const EDGE_A = 240
const EDGE_E = 340
const EDGE_F = 440
const BAND_HYST = 8

export function bandAt(width: number): Band {
  if (width < EDGE_A) return 'a'
  if (width < EDGE_E) return 'e'
  if (width < EDGE_F) return 'f2'
  return 'f3'
}

export function bandNext(width: number, prev: Band): Band {
  const up = (band: Band): Band => {
    if (band === 'a' && width >= EDGE_A) return up('e')
    if (band === 'e' && width >= EDGE_E) return up('f2')
    if (band === 'f2' && width >= EDGE_F) return 'f3'
    return band
  }
  const down = (band: Band): Band => {
    if (band === 'f3' && width < EDGE_F - BAND_HYST) return down('f2')
    if (band === 'f2' && width < EDGE_E - BAND_HYST) return down('e')
    if (band === 'e' && width < EDGE_A - BAND_HYST) return 'a'
    return band
  }
  return down(up(prev))
}

export function manualVariant(raw: string | null): ListVariant | null {
  if (raw === 'a' || raw === 'b' || raw === 'c' || raw === 'd' || raw === 'e' || raw === 'f') return raw
  return null
}

export function layoutOf(manual: ListVariant | null, band: Band): SideLayout {
  if (manual) return { variant: manual, cols: manual === 'f' && band === 'f3' ? 3 : 2 }
  if (band === 'a') return { variant: 'a', cols: 2 }
  if (band === 'e') return { variant: 'e', cols: 2 }
  return { variant: 'f', cols: band === 'f3' ? 3 : 2 }
}

const LIST_W_KEY = 'board.threadListWidth'
export const LIST_W_MIN = 200
export const LIST_W_MAX = 480
const LIST_W_DEFAULT = 290

export function fitListWidth(w: number): number {
  return Math.round(Math.min(LIST_W_MAX, Math.max(LIST_W_MIN, w)))
}

export function storedListWidth(): number {
  try {
    const v = Number(localStorage.getItem(LIST_W_KEY))
    if (Number.isFinite(v) && v > 0) return fitListWidth(v)
  } catch {
    return LIST_W_DEFAULT
  }
  return LIST_W_DEFAULT
}

export function saveListWidth(w: number) {
  try {
    localStorage.setItem(LIST_W_KEY, String(w))
  } catch {
    return
  }
}

export const SIDE_FRAME = 'rounded-panel border border-primaryStroke bg-backgroundSecondary'
export const SIDE_BAR = 'flex items-center gap-1 bg-backgroundSecondary px-2 pb-3 pt-1'
export const SIDE_BODY = 'px-1 pb-1'

export const SIDE_LINK: Record<ListVariant, string> = {
  a: 'flex min-w-0 items-start gap-2 rounded-control border px-1.5 py-1',
  b: 'flex h-6 min-w-0 items-center gap-1.5 rounded-control border px-1',
  c: 'flex min-w-0 flex-col gap-0.5 rounded-control border-l-2 px-1.5 py-1',
  d: 'flex min-w-0 items-baseline gap-1 rounded-control px-1 py-1',
  e: 'flex min-w-0 flex-col overflow-hidden rounded-card border',
  f: 'flex min-w-0 flex-col gap-1 rounded-card border p-0.5'
}

export const SIDE_PICTURE = {
  b: 'relative h-5 w-5 shrink-0 overflow-hidden rounded-control',
  e: 'relative block aspect-[8/5] w-full overflow-hidden',
  f: 'relative block aspect-square w-full overflow-hidden rounded-card'
}

export const SIDE_TITLE = {
  e: 'flex items-start px-1.5 py-1',
  f: 'flex items-start px-0.5'
}

export function sideList({ variant, cols }: SideLayout): string {
  if (variant === 'f') return cols === 3 ? 'grid grid-cols-3 gap-1.5' : 'grid grid-cols-2 gap-1.5'
  if (variant === 'e') return 'flex flex-col gap-2'
  return variant === 'a' || variant === 'c' ? 'flex flex-col gap-0.5' : 'flex flex-col gap-0'
}

export function sideRow(variant: ListVariant): string | undefined {
  return variant === 'd' ? 'border-b border-primaryStroke last:border-b-0' : undefined
}

const TITLES = [['w-4/5'], ['w-full', 'w-1/2'], ['w-3/5'], ['w-11/12'], ['w-[95%]', 'w-2/5'], ['w-2/3']] as const

export function sideTitle(variant: ListVariant, i: number): readonly string[] {
  const lines = TITLES[i % TITLES.length] ?? TITLES[0]
  return variant === 'b' || variant === 'd' ? lines.slice(0, 1) : lines
}

export function sideSizes({ variant, cols }: SideLayout, width: number, rem = 1): BoneSizes {
  const room = width - 2 - 8 * rem
  const title = (i: number) => sideTitle(variant, i).length * 16 * rem
  if (variant === 'f') return { cols, gap: 6 * rem, tall: (i) => (room - 6 * rem * (cols - 1)) / cols + 4 * rem + title(i) }
  if (variant === 'e') return { cols: 1, gap: 8 * rem, tall: (i) => ((room - 2) * 5) / 8 + 2 + 8 * rem + title(i) }
  if (variant === 'a') return { cols: 1, gap: 2 * rem, tall: (i) => 2 + 8 * rem + title(i) }
  if (variant === 'c') return { cols: 1, gap: 2 * rem, tall: (i) => 26 * rem + title(i) }
  return { cols: 1, gap: 0, tall: () => (variant === 'b' ? 24 * rem : 28 * rem + 1) }
}
