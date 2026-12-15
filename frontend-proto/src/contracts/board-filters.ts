export interface BoardFilters {
  hidden_boards: string[]
  words: string[]
}

export const GET_FILTERS = 'GET /api/me/board-filters'
export const PUT_FILTERS = 'PUT /api/me/board-filters'

const EMPTY: BoardFilters = { hidden_boards: [], words: [] }
const KEY = 'boards:filters'
const memory = new Map<string, BoardFilters>()
const listeners = new Set<() => void>()
let localRaw = ''
let localSnap: BoardFilters = EMPTY

function emit() {
  listeners.forEach((fn) => fn())
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

function readLocal(): BoardFilters {
  let raw = ''
  try {
    raw = localStorage.getItem(KEY) ?? ''
  } catch {
    raw = ''
  }
  if (raw === localRaw) return localSnap
  localRaw = raw
  if (!raw) {
    localSnap = EMPTY
    return localSnap
  }
  try {
    const parsed = JSON.parse(raw) as BoardFilters
    const hidden_boards = strings(parsed.hidden_boards)
    const words = strings(parsed.words)
    localSnap = hidden_boards.length || words.length ? { hidden_boards, words } : EMPTY
  } catch {
    localSnap = EMPTY
  }
  return localSnap
}

export function subscribeFilters(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getFilters(author: string | null): BoardFilters {
  if (!author) return readLocal()
  return memory.get(author) ?? EMPTY
}

export function putFilters(author: string | null, body: BoardFilters): BoardFilters {
  const next = { hidden_boards: strings(body.hidden_boards), words: strings(body.words).map((word) => word.toLowerCase()) }
  const stored = next.hidden_boards.length || next.words.length ? next : EMPTY
  if (!author) {
    const raw = JSON.stringify(stored)
    try {
      localStorage.setItem(KEY, raw)
    } catch {
      return getFilters(null)
    }
    localRaw = raw
    localSnap = stored
  } else {
    memory.set(author, stored)
  }
  emit()
  return stored
}

export function allows(filters: BoardFilters, board: string, text: string): boolean {
  if (filters.hidden_boards.includes(board)) return false
  const hay = text.toLowerCase()
  return !filters.words.some((word) => hay.includes(word))
}
