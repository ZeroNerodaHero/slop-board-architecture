import { request } from '@/infra/api'

export interface BoardFilters {
  words: string[]
}

export const NO_FILTERS: BoardFilters = { words: [] }

const WORD = /^[a-z0-9]{1,32}$/

export function wordOk(word: string): boolean {
  return WORD.test(word)
}

export function getFilters(): Promise<BoardFilters> {
  return request<BoardFilters>('GET', '/api/me/board-filters')
}

export function hideWord(word: string): Promise<null> {
  return request<null>('POST', '/api/me/board-filters/words', { word })
}

export function showWord(word: string): Promise<null> {
  return request<null>('DELETE', `/api/me/board-filters/words/${encodeURIComponent(word)}`)
}

const KEY = 'boards:filters'
const listeners = new Set<() => void>()
let localRaw: string | null = null
let localSnap: BoardFilters = NO_FILTERS

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
}

export function readLocalFilters(): BoardFilters {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    raw = null
  }
  if (raw === localRaw) return localSnap
  localRaw = raw
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<BoardFilters>) : {}
    localSnap = { words: strings(parsed.words) }
  } catch {
    localSnap = NO_FILTERS
  }
  return localSnap
}

export function writeLocalFilters(next: BoardFilters): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    return
  }
  listeners.forEach((fn) => fn())
}

export function subscribeLocalFilters(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function allows(filters: BoardFilters, text: string): boolean {
  const hay = text.toLowerCase()
  return !filters.words.some((word) => hay.includes(word))
}
