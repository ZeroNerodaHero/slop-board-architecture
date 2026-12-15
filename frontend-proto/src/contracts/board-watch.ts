export interface WatchEntry {
  board: string
  slug: string
}

export interface WatchList {
  threads: WatchEntry[]
}

export const GET_WATCH = 'GET /api/me/watches'
export const PUT_WATCH = 'PUT /api/me/watches/:board/:slug'

const EMPTY: WatchList = { threads: [] }
const KEY = 'boards:watch'
const memory = new Map<string, WatchList>()
const listeners = new Set<() => void>()
let localRaw = ''
let localSnap: WatchList = EMPTY

function emit() {
  listeners.forEach((fn) => fn())
}

function entryOk(value: unknown): value is WatchEntry {
  if (!value || typeof value !== 'object') return false
  const item = value as WatchEntry
  return typeof item.board === 'string' && typeof item.slug === 'string'
}

function readLocal(): WatchList {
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
    const parsed = JSON.parse(raw) as WatchList
    const threads = Array.isArray(parsed.threads) ? parsed.threads.filter(entryOk) : []
    localSnap = threads.length ? { threads } : EMPTY
  } catch {
    localSnap = EMPTY
  }
  return localSnap
}

export function subscribeWatch(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getWatch(author: string | null): WatchList {
  if (!author) return readLocal()
  return memory.get(author) ?? EMPTY
}

export function putWatch(author: string | null, body: WatchList): WatchList {
  const threads = body.threads.filter(entryOk)
  const next = threads.length ? { threads } : EMPTY
  if (!author) {
    const raw = JSON.stringify(next)
    try {
      localStorage.setItem(KEY, raw)
    } catch {
      return getWatch(null)
    }
    localRaw = raw
    localSnap = next
  } else {
    memory.set(author, next)
  }
  emit()
  return next
}
