import { RiCloseLine, RiKey2Line } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { meAtom } from '@/infra/atoms/auth-atoms'
import { MOBILE_QUERY } from '@/infra/mobile'
import { ATTACH_GAP } from '@/shared-components/AttachMenu'
import { COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, IN_PILL, INPUT } from '@/shared-components/input'
import { Tooltip } from '@/shared-components/Tooltip'
import { useStackedWindow } from '@/shared-components/useStackedWindow'
import { cn } from '@/utils/cn'

const EDGE = 6

export function useAuthor(): string | undefined {
  const me = useAtomValue(meAtom)
  return typeof me === 'string' ? me : undefined
}

export function TripcodeControl({
  id,
  value,
  onChange
}: {
  id: string
  value: string
  onChange: (next: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)
  const pop = useRef<HTMLDivElement | null>(null)
  const input = useRef<HTMLInputElement | null>(null)
  const active = value.trim().length > 0
  const shown = open && host !== null

  useStackedWindow(pop, 'attach', shown)

  const close = (refocus = false) => {
    setOpen(false)
    if (refocus) button.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const el = pop.current
    if (!shown || !el) return
    const place = () => {
      const a = button.current?.getBoundingClientRect()
      if (!a) return
      const vw = document.documentElement.clientWidth
      const vh = document.documentElement.clientHeight
      const phone = window.matchMedia(MOBILE_QUERY).matches
      const left = phone ? Math.max(EDGE, vw - el.offsetWidth - 10) : Math.max(EDGE, Math.min(a.right - el.offsetWidth, vw - el.offsetWidth - EDGE))
      const bottom = a.top - ATTACH_GAP
      el.style.left = `${left}px`
      el.style.bottom = `${vh - bottom}px`
    }
    place()
    input.current?.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    observer.observe(el)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && (pop.current?.contains(e.target) || button.current?.contains(e.target))) return
      setOpen(false)
    }
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      close(true)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [shown])

  return (
    <>
      <Tooltip content={open ? null : active ? 'tripcode on' : 'tripcode'}>
        <button
          ref={button}
          id={id}
          type="button"
          aria-label="tripcode"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? `${id}-pop` : undefined}
          data-active={active || undefined}
          onClick={() => {
            if (!open) setHost(button.current?.closest<HTMLElement>('dialog:modal') ?? document.body)
            setOpen((was) => !was)
          }}
          className={cn(
            COMPOSER_SLOT,
            IN_PILL,
            FIELD_BUTTON,
            FIELD_BUTTON_SQUARE,
            'relative',
            (open || active) && 'text-primaryBlue',
            open && 'bg-backgroundTertiary'
          )}
        >
          <RiKey2Line aria-hidden size={17} />
          {active && <span aria-hidden className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-avatar bg-primaryBlue" />}
        </button>
      </Tooltip>
      {shown &&
        createPortal(
          <div
            ref={pop}
            id={`${id}-pop`}
            role="dialog"
            aria-label="tripcode"
            className="fixed left-0 w-56 rounded-panel border border-primaryStroke bg-backgroundSecondary p-2 text-sm motion-safe:animate-attach-in"
          >
            <div className="relative flex items-center gap-1.5">
              <label htmlFor={`${id}-input`} className="sr-only">
                tripcode
              </label>
              <input
                ref={input}
                id={`${id}-input`}
                type="password"
                value={value}
                placeholder="tripcode"
                autoComplete="off"
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    close(true)
                  }
                }}
                className={cn(INPUT, 'h-8 min-w-0 flex-1 text-sm')}
              />
              {active && (
                <Tooltip content="clear">
                  <button
                    type="button"
                    aria-label="clear tripcode"
                    onClick={() => {
                      onChange('')
                      input.current?.focus({ preventScroll: true })
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-transparent text-textTertiary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none"
                  >
                    <RiCloseLine aria-hidden size={15} />
                  </button>
                </Tooltip>
              )}
            </div>
          </div>,
          host
        )}
    </>
  )
}
