import { RiAddLine } from '@remixicon/react'
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { useIsMobile } from '@/infra/mobile'
import { shouldIgnore } from '@/infra/save-shortcut'
import { useSheetBack } from '@/shared-components/MobileSheet'
import { Tooltip } from '@/shared-components/Tooltip'
import { useStackedWindow } from '@/shared-components/useStackedWindow'
import { cn } from '@/utils/cn'

const GAP = 4
const EDGE = 4
const PANEL = 'border-secondaryStroke bg-backgroundTertiary text-textPrimary motion-safe:animate-attach-in'
const ROW =
  'flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-sm hover:bg-backgroundSecondary focus-visible:bg-backgroundSecondary focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-40 max-md:h-11 max-md:text-[15px]'

export interface MediaRow {
  id: string
  label: string
  icon: ReactNode
  count: string
  off: boolean
  refusal: string
  onPick: () => void
}

export function MediaMenu({
  id,
  count,
  lit,
  open,
  onOpen,
  rows,
  onRefuse
}: {
  id: string
  count: string
  lit: boolean
  open: boolean
  onOpen: (open: boolean) => void
  rows: readonly MediaRow[]
  onRefuse: (words: string) => void
}) {
  const phone = useIsMobile()
  const button = useRef<HTMLButtonElement | null>(null)
  const pop = useRef<HTMLDivElement | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const shown = open && host !== null
  const tell = useRef(onOpen)
  useLayoutEffect(() => {
    tell.current = onOpen
  })
  useStackedWindow(pop, 'media-menu', shown)
  useSheetBack(() => onOpen(false), shown)

  const close = () => {
    onOpen(false)
    button.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const el = pop.current
    if (!shown || phone || !el) return
    const place = () => {
      const a = button.current?.getBoundingClientRect()
      if (!a) return
      const { clientWidth: vw, clientHeight: vh } = document.documentElement
      const h = el.offsetHeight
      const under = a.bottom + GAP
      const top = under + h <= vh - EDGE ? under : Math.max(EDGE, a.top - GAP - h)
      el.style.left = `${Math.max(EDGE, Math.min(a.left, vw - el.offsetWidth - EDGE))}px`
      el.style.top = `${top}px`
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [shown, phone])

  useLayoutEffect(() => {
    if (shown) pop.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
  }, [shown])

  useEffect(() => {
    if (!shown) return
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && (pop.current?.contains(e.target) || button.current?.contains(e.target))) return
      tell.current(false)
    }
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || shouldIgnore(e)) return
      e.preventDefault()
      e.stopPropagation()
      tell.current(false)
      button.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [shown])

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      close()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = Array.from(pop.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }

  const list = rows.map((row) => (
    <button
      key={row.id}
      id={row.id}
      role="menuitem"
      type="button"
      aria-disabled={row.off || undefined}
      onClick={() => {
        if (row.off) {
          onRefuse(row.refusal)
          if (phone) close()
          return
        }
        close()
        row.onPick()
      }}
      className={ROW}
    >
      {row.icon}
      {row.label}
      <span className="ml-auto font-code text-[11px] text-textTertiary tabular-nums">{row.count}</span>
    </button>
  ))

  return (
    <>
      <Tooltip content={open ? null : 'add media'}>
        <button
          ref={button}
          id={id}
          type="button"
          aria-label="add media"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? `${id}-menu` : undefined}
          onClick={() => {
            setHost(button.current?.closest<HTMLElement>('dialog:modal') ?? document.body)
            onOpen(!open)
          }}
          className={cn(
            'flex h-[72px] w-[72px] shrink-0 flex-col items-center justify-center gap-1 rounded-card border border-dashed border-secondaryStroke text-textSecondary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:text-primaryBlue focus-visible:outline-none max-md:h-16 max-md:w-16',
            (open || lit) && 'border-primaryBlue text-primaryBlue'
          )}
        >
          <RiAddLine aria-hidden size={22} />
          <span className="font-code text-[11px] leading-[14px] text-textTertiary tabular-nums">{count}</span>
        </button>
      </Tooltip>
      {shown &&
        createPortal(
          phone ? (
            <div ref={pop} className="fixed inset-0">
              <div aria-hidden className="absolute inset-0 bg-black/[0.55]" onClick={close} />
              <div
                id={`${id}-menu`}
                role="menu"
                aria-label="add media"
                onKeyDown={keys}
                className={cn('absolute inset-x-0 bottom-[max(0px,calc(var(--kbh,0px)-var(--vvt,0px)))] rounded-t-panel border-t px-1.5 pb-[max(14px,env(safe-area-inset-bottom))] pt-1.5', PANEL)}
              >
                {list}
              </div>
            </div>
          ) : (
            <div ref={pop} id={`${id}-menu`} role="menu" aria-label="add media" onKeyDown={keys} className={cn('fixed left-0 top-0 w-[184px] rounded-panel border p-1', PANEL)}>
              {list}
            </div>
          ),
          host
        )}
    </>
  )
}
