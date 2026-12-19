import { api, ApiError } from '@/infra/api'

export const POST_AS = 'board.postAs.'

export type Shown = string | null

const listeners = new Set<() => void>()

export function readPostAs(board: string): boolean {
  try {
    return localStorage.getItem(POST_AS + board) === 'account'
  } catch {
    return false
  }
}

export function writePostAs(board: string, account: boolean) {
  try {
    localStorage.setItem(POST_AS + board, account ? 'account' : 'anon')
  } catch {
    return
  } finally {
    listeners.forEach((fn) => fn())
  }
}

export function subscribePostAs(fn: () => void) {
  listeners.add(fn)
  const storage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(POST_AS)) fn()
  }
  window.addEventListener('storage', storage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', storage)
  }
}

export function shownOf(me: unknown, stored: boolean): Shown {
  return typeof me === 'string' && stored ? me : null
}

export function shownAt(board: string, me: unknown): Shown {
  return shownOf(me, readPostAs(board))
}

export interface ChipWords {
  text: string
  label: string
  can: boolean
}

export function chipWords(me: unknown, shown: Shown): ChipWords {
  if (typeof me !== 'string') return { text: 'anon', label: 'posting as anon', can: false }
  if (shown === null) return { text: 'anon', label: `posting as anon, switch to ${me}`, can: true }
  return { text: shown, label: `posting as ${shown}, switch to anon`, can: true }
}

export function togglePostAs(board: string, me: unknown, shown: Shown) {
  if (typeof me !== 'string') return
  writePostAs(board, shown === null)
}

export class PostAsChanged extends Error {
  constructor() {
    super('who you post as changed')
  }
}

async function signedInAs(): Promise<string | null> {
  try {
    return (await api.me()).name
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return null
    throw err
  }
}

export async function asAccountAt({
  board,
  pressed,
  me,
  onStale,
  ask = signedInAs
}: {
  board: string
  pressed: Shown
  me: () => unknown
  onStale?: () => void
  ask?: () => Promise<string | null>
}): Promise<boolean> {
  if (pressed !== null && (await ask()) !== pressed) {
    onStale?.()
    throw new PostAsChanged()
  }
  if (shownAt(board, me()) !== pressed) throw new PostAsChanged()
  return pressed !== null
}
