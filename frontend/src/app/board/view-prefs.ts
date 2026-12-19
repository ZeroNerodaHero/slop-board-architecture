import { useSyncExternalStore } from 'react'

import type { ThreadCard } from '@/contracts/model'

export type BoardView = 'catalog' | 'list'
export type BoardSort = 'bump' | 'new' | 'replies'

export interface ViewPrefs {
  view: BoardView
  sort: BoardSort
  noImages: boolean
}

export const VIEW_KEY = 'boards:view'
export const SORT_KEY = 'boards:sort'
export const IMAGES_KEY = 'boards:no-images'

export const DEFAULT_PREFS: ViewPrefs = { view: 'catalog', sort: 'bump', noImages: false }

const listeners = new Set<() => void>()
let raw = ''
let snap: ViewPrefs = DEFAULT_PREFS

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    return
  }
}

export function readViewPrefs(): ViewPrefs {
  const view = read(VIEW_KEY)
  const sort = read(SORT_KEY)
  const images = read(IMAGES_KEY)
  const key = `${view}|${sort}|${images}`
  if (key === raw) return snap
  raw = key
  snap = {
    view: view === 'list' ? 'list' : 'catalog',
    sort: sort === 'new' || sort === 'replies' ? sort : 'bump',
    noImages: images === '1'
  }
  return snap
}

function emit() {
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  const storage = (e: StorageEvent) => {
    if (e.key === VIEW_KEY || e.key === SORT_KEY || e.key === IMAGES_KEY) fn()
  }
  window.addEventListener('storage', storage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', storage)
  }
}

export function setView(view: BoardView) {
  write(VIEW_KEY, view)
  emit()
}

export function setSort(sort: BoardSort) {
  write(SORT_KEY, sort === 'bump' ? null : sort)
  emit()
}

export function setNoImages(on: boolean) {
  write(IMAGES_KEY, on ? '1' : null)
  emit()
}

export function useViewPrefs(): ViewPrefs {
  return useSyncExternalStore(subscribe, readViewPrefs, () => DEFAULT_PREFS)
}

const ORDER: Record<Exclude<BoardSort, 'bump'>, (a: ThreadCard, b: ThreadCard) => number> = {
  new: (a, b) => b.createdAt - a.createdAt,
  replies: (a, b) => b.replies - a.replies
}

export function arrange(cards: ThreadCard[], prefs: ViewPrefs): ThreadCard[] {
  const shown = prefs.noImages ? cards.map((card) => (card.thumb ? { ...card, thumb: null } : card)) : cards
  if (prefs.sort === 'bump') return shown
  const by = ORDER[prefs.sort]
  return [...shown].sort((a, b) => Number(b.sticky) - Number(a.sticky) || by(a, b))
}
