import { type RefObject, useLayoutEffect } from 'react'

const KEY = 'home-tops'

function load(): Map<string, number> {
  try {
    const list: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]')
    return new Map(Array.isArray(list) ? (list as [string, number][]) : [])
  } catch {
    return new Map()
  }
}

const tops = load()

function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...tops]))
  } catch {
    return
  }
}

export const keptTop = (name: string): number => tops.get(name) ?? 0

export function useKeptTop(ref: RefObject<HTMLElement | null>, name: string, restore: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let want = restore ? keptTop(name) : 0
    const land = () => {
      if (!want) return
      el.scrollTop = want
      if (Math.abs(el.scrollTop - want) < 1) want = 0
    }
    const quit = () => {
      want = 0
    }
    const note = () => {
      if (!want) tops.set(name, el.scrollTop)
    }
    land()
    if (!want) note()
    const watch = new ResizeObserver(land)
    if (el.firstElementChild) watch.observe(el.firstElementChild)
    el.addEventListener('pointerdown', quit, { passive: true })
    el.addEventListener('wheel', quit, { passive: true })
    el.addEventListener('scroll', note, { passive: true })
    window.addEventListener('pagehide', save)
    return () => {
      watch.disconnect()
      el.removeEventListener('pointerdown', quit)
      el.removeEventListener('wheel', quit)
      el.removeEventListener('scroll', note)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [ref, name, restore])
}
