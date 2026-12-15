import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/cn'

type At = 'top' | 'bottom' | 'left' | 'right'

const OPPOSITE: Record<At, At> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }

export function Tooltip({ content, children, at = 'top' }: { content: ReactNode; children: ReactNode; at?: At }) {
  const id = useId()
  const wrap = useRef<HTMLSpanElement>(null)
  const tip = useRef<HTMLSpanElement>(null)
  const [on, setOn] = useState(false)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const wait = useRef(0)

  useEffect(() => () => window.clearTimeout(wait.current), [])

  function show(delay: number) {
    window.clearTimeout(wait.current)
    const el = wrap.current
    if (!el || content == null || content === '') return
    const go = () => setHost(el.closest<HTMLElement>('dialog[open]') ?? document.body)
    if (delay <= 0) {
      go()
      setOn(true)
      return
    }
    wait.current = window.setTimeout(() => {
      go()
      setOn(true)
    }, delay)
  }

  function hide() {
    window.clearTimeout(wait.current)
    setOn(false)
  }

  useLayoutEffect(() => {
    if (!on || !wrap.current || !tip.current) return
    const anchor = [...wrap.current.children].map((el) => el.getBoundingClientRect()).find((r) => r.width > 0 || r.height > 0)
    const box = tip.current
    if (!anchor) return
    const gap = 8
    const edge = 8
    const place = (side: At) => {
      const w = box.offsetWidth
      const h = box.offsetHeight
      if (side === 'top') return { left: anchor.left + anchor.width / 2 - w / 2, top: anchor.top - gap - h }
      if (side === 'bottom') return { left: anchor.left + anchor.width / 2 - w / 2, top: anchor.bottom + gap }
      if (side === 'left') return { left: anchor.left - gap - w, top: anchor.top + anchor.height / 2 - h / 2 }
      return { left: anchor.right + gap, top: anchor.top + anchor.height / 2 - h / 2 }
    }
    const fits = (side: At, pos: { left: number; top: number }) => {
      const w = box.offsetWidth
      const h = box.offsetHeight
      if (side === 'top') return pos.top >= edge
      if (side === 'bottom') return pos.top + h <= window.innerHeight - edge
      if (side === 'left') return pos.left >= edge
      return pos.left + w <= window.innerWidth - edge
    }
    let side = at
    let pos = place(side)
    if (!fits(side, pos)) {
      side = OPPOSITE[side]
      pos = place(side)
    }
    const w = box.offsetWidth
    const h = box.offsetHeight
    box.style.left = `${Math.max(edge, Math.min(pos.left, window.innerWidth - w - edge))}px`
    box.style.top = `${Math.max(edge, Math.min(pos.top, window.innerHeight - h - edge))}px`
  }, [on, at, content])

  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [on])

  return (
    <>
      <span
        ref={wrap}
        className="contents"
        onPointerEnter={(e) => {
          if (e.pointerType === 'touch') return
          show(280)
        }}
        onPointerLeave={hide}
        onFocus={() => show(0)}
        onBlur={hide}
      >
        {children}
      </span>
      {on && content != null && content !== '' && host &&
        createPortal(
          <span id={id} role="tooltip" ref={tip} className={cn('pointer-events-none fixed left-0 top-0 z-[60] whitespace-nowrap rounded-card border border-primaryStroke bg-backgroundSecondary px-2 py-1 text-xs font-semibold text-textPrimary')}>
            {content}
          </span>,
          host
        )}
    </>
  )
}
