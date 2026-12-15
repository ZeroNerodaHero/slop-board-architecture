import { useSyncExternalStore } from 'react'

export type Shape = 'block' | 'soft' | 'bubble'

interface Prefs {
  shape: Shape
  forceMock: boolean
}

const KEY = 'proto-prefs'

function load(): Prefs {
  const base: Prefs = { shape: 'block', forceMock: false }
  if (typeof localStorage === 'undefined') return base
  try {
    const raw = localStorage.getItem(KEY)
    const shape = localStorage.getItem('proto-shape')
    if (shape === 'soft' || shape === 'bubble' || shape === 'block') base.shape = shape
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<Prefs>
    if (parsed.shape === 'soft' || parsed.shape === 'bubble' || parsed.shape === 'block') base.shape = parsed.shape
    if (typeof parsed.forceMock === 'boolean') base.forceMock = parsed.forceMock
  } catch {
    return base
  }
  return base
}

let prefs = load()
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function save() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs))
    localStorage.setItem('proto-shape', prefs.shape)
  } catch {
    return
  }
}

export const prefStore = {
  get: () => prefs,
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  setShape(shape: Shape) {
    prefs = { ...prefs, shape }
    save()
    emit()
  },
  setMock(forceMock: boolean) {
    prefs = { ...prefs, forceMock }
    save()
    emit()
  }
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(prefStore.subscribe, prefStore.get, prefStore.get)
}
