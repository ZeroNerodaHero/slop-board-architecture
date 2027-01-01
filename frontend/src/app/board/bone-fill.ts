import { type RefObject, useLayoutEffect, useRef, useState } from 'react'

const MOST = 200

export interface BoneSizes {
  cols: number
  gap: number
  tall: (i: number) => number
}

export function fillCount(room: number, { cols, gap, tall }: BoneSizes, most: number | null = null): { count: number; over: boolean } {
  const end = Math.min(MOST, most ?? MOST)
  let count = 0
  let high = 0
  while (high < room && count < end) {
    high += Math.max(...Array.from({ length: cols }, (_, at) => tall(count + at))) + gap
    count += cols
  }
  return { count: Math.min(count, end), over: high - gap > room }
}

export function useBoneRoom<T extends HTMLElement>(): { ref: RefObject<T | null>; room: number; wide: number; rem: number } {
  const ref = useRef<T>(null)
  const [size, setSize] = useState(() => ({ room: window.innerHeight, wide: window.innerWidth, rem: 1 }))
  useLayoutEffect(() => {
    const el = ref.current
    const pane = el?.closest<HTMLElement>('[data-bone-room]')
    if (!el || !pane) return
    const measure = () => {
      if (pane.clientHeight < 1) return
      const from = el.closest('[data-list-start]') ?? pane
      const room = Math.ceil(pane.clientHeight - (el.getBoundingClientRect().top - from.getBoundingClientRect().top))
      const wide = window.innerWidth
      const rem = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16
      setSize((was) => (was.room === room && was.wide === wide && was.rem === rem ? was : { room, wide, rem }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(pane)
    return () => ro.disconnect()
  }, [])
  return { ref, ...size }
}
