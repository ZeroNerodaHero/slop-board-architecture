import { type RefObject, useEffect, useState } from 'react'

export function useShownOnce(box: RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = box.current
    if (shown || !el) return
    const watch = new IntersectionObserver((seen) => {
      if (seen.some((one) => one.isIntersecting)) setShown(true)
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [box, shown])
  return shown
}
