import { RiLoader4Line } from '@remixicon/react'

export const SHAKE = 'motion-safe:animate-shake'

export function shake(el: HTMLElement | null) {
  if (!el) return
  el.style.animation = 'none'
  void el.offsetWidth
  el.style.animation = ''
}

export function BusySpinner({ size }: { size: number }) {
  return <RiLoader4Line aria-hidden size={size} className="shrink-0 motion-safe:animate-spin" />
}
