import { type RefObject, useEffect, useState } from 'react'

const NEAR_PX = 1500

const told = new WeakMap<Element, (near: boolean) => void>()
const watches = new WeakMap<Element, IntersectionObserver>()

function watchIn(pane: Element): IntersectionObserver {
  const kept = watches.get(pane)
  if (kept) return kept
  const watch = new IntersectionObserver((seen) => seen.forEach((one) => told.get(one.target)?.(one.isIntersecting)), { root: pane, rootMargin: `${NEAR_PX}px 0px` })
  watches.set(pane, watch)
  return watch
}

export function useNearScreen(row: RefObject<HTMLElement | null>, pane: string): boolean {
  const [near, setNear] = useState(true)
  useEffect(() => {
    const el = row.current
    const root = el?.closest(pane)
    if (!el || !root) return
    const watch = watchIn(root)
    told.set(el, setNear)
    watch.observe(el)
    return () => watch.unobserve(el)
  }, [row, pane])
  return near
}
