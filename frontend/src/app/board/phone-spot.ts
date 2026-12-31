import type { PhoneView } from '@/app/board/view-prefs'
import { hashed } from '@/infra/about-kept'

export interface ListSpot {
  top: number
  slug: string | null
  look: string
  sort: string
}

type Shown = Pick<ListSpot, 'look' | 'sort'> & { slugs: string[] }

const EDGE_PX = 1
const WORDS_SUM = 4

export function lookOf(view: PhoneView, width: number, words: string[]): string {
  const sum = hashed(words.join(' ')).slice(-WORDS_SUM)
  return view === 'rows' ? `${view} ${sum}` : `${view} ${width} ${sum}`
}

export function firstBelow(ends: number, endOf: (at: number) => number, edge: number): number {
  let [low, high] = [0, ends]
  while (low < high) {
    const middle = (low + high) >> 1
    if (endOf(middle) > edge) high = middle
    else low = middle + 1
  }
  return low
}

export function placeOf(slug: string | null, slugs: string[], before: string[]): number {
  if (slug === null) return -1
  const now = new Map(slugs.map((one, at) => [one, at]))
  const from = before.indexOf(slug)
  const next = [slug, ...(from < 0 ? [] : before.slice(from + 1))].find((one) => now.has(one))
  return next === undefined ? -1 : (now.get(next) ?? -1)
}

export function spotAt(box: HTMLElement, list: Element | null, { look, sort, slugs }: Shown): ListSpot {
  const top = box.scrollTop
  const edge = box.getBoundingClientRect().top + EDGE_PX
  const rows = list?.children
  const at = rows ? firstBelow(rows.length, (i) => rows[i]?.getBoundingClientRect().bottom ?? Infinity, edge) : -1
  return { top, slug: slugs[at] ?? null, look, sort }
}

export function spotTop(spot: ListSpot, box: HTMLElement, list: Element | null, before: string[], { look, sort, slugs }: Shown): number {
  if (spot.sort !== sort) return 0
  if (spot.top <= 0 || spot.look === look || !list) return spot.top
  const at = placeOf(spot.slug, slugs, before)
  const row = list.children[at]
  if (!row) return spot.top
  if (at === 0) return 0
  return row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - parseFloat(getComputedStyle(list).paddingTop)
}
