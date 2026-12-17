import { request } from '@/infra/api'

export interface BoardFilters {
  hiddenBoards: string[]
  words: string[]
  hiddenThreads: { board: string; slug: string }[]
}

export const NO_FILTERS: BoardFilters = { hiddenBoards: [], words: [], hiddenThreads: [] }

export function getFilters(): Promise<BoardFilters> {
  return request<BoardFilters>('GET', '/api/me/board-filters')
}

export function putFilters(body: BoardFilters): Promise<BoardFilters> {
  return request<BoardFilters>('PUT', '/api/me/board-filters', body)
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

function threadRefs(value: unknown): BoardFilters['hiddenThreads'] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is { board: string; slug: string } => !!item && typeof item.board === 'string' && typeof item.slug === 'string')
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
    localSnap = { hiddenBoards: strings(parsed.hiddenBoards), words: strings(parsed.words), hiddenThreads: threadRefs(parsed.hiddenThreads) }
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

export function allows(filters: BoardFilters, board: string, text: string): boolean {
  if (filters.hiddenBoards.includes(board)) return false
  const hay = text.toLowerCase()
  return !filters.words.some((word) => hay.includes(word))
}
