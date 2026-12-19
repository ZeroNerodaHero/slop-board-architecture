import { api, ApiError } from '@/infra/api'
import { errorCodeOf } from '@/infra/ip-ban'

export const POST_AS = 'board.postAs.'

export type Shown = string | null

const listeners = new Set<() => void>()
const memory = new Map<string, boolean>()

export function readPostAs(board: string): boolean {
  const kept = memory.get(board)
  if (kept !== undefined) return kept
  try {
    return localStorage.getItem(POST_AS + board) === 'account'
  } catch {
    return false
  }
}

export function writePostAs(board: string, account: boolean) {
  try {
    localStorage.setItem(POST_AS + board, account ? 'account' : 'anon')
    memory.delete(board)
  } catch {
    memory.set(board, account)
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
  you: boolean
  label: string
  can: boolean
}

const LOOKS_ANON = new Set(['anon', 'anonymous'])

export function chipWords(me: unknown, shown: Shown): ChipWords {
  if (typeof me !== 'string') return { text: 'anon', you: false, label: 'posting anonymously', can: false }
  if (shown === null) return { text: 'anon', you: false, label: `posting anonymously, switch to your account ${me}`, can: true }
  return { text: shown, you: LOOKS_ANON.has(shown), label: `posting as your account ${shown}, switch to anonymous`, can: true }
}

export function chipText(words: ChipWords): string {
  return words.you ? `${words.text} (you)` : words.text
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

export function postAsChanged(err: unknown): boolean {
  return err instanceof PostAsChanged || errorCodeOf(err) === 'post_as_changed'
}

export type PostAsBody = { asAccount: true; asName: string } | { asAccount: false }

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
}): Promise<PostAsBody> {
  if (pressed !== null && (await ask()) !== pressed) {
    onStale?.()
    throw new PostAsChanged()
  }
  if (shownAt(board, me()) !== pressed) throw new PostAsChanged()
  return pressed === null ? { asAccount: false } : { asAccount: true, asName: pressed }
}

const stranded = new Map<string, string>()
const strandListeners = new Set<() => void>()
let strandedWords: { title: string; kept: boolean } | null = null

export function strand(key: string, text: string, title: string | null) {
  const kept = text.trim().length > 0
  if (kept) stranded.set(key, text)
  if (title) strandedWords = { title, kept }
  strandListeners.forEach((fn) => fn())
}

export function takeStranded(key: string): string | null {
  const text = stranded.get(key) ?? null
  stranded.delete(key)
  return text
}

export function strandedNotice() {
  return strandedWords
}

export function clearStrandedNotice() {
  strandedWords = null
  strandListeners.forEach((fn) => fn())
}

export function subscribeStranded(fn: () => void) {
  strandListeners.add(fn)
  return () => {
    strandListeners.delete(fn)
  }
}
