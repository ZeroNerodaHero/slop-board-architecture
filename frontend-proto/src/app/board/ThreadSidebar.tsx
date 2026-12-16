import { RiCloseLine } from '@remixicon/react'
import { type MouseEvent, type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import type { ThreadCard } from '@/contracts/model'
import { ICON_BUTTON } from '@/shared-components/live/Collapsible'
import { focusOnOpen, SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

type ListVariant = 'a' | 'b' | 'c' | 'd' | 'e' | 'f'

function listVariant(raw: string | null): ListVariant {
  if (raw === 'a' || raw === 'b' || raw === 'c' || raw === 'd' || raw === 'f') return raw
  return 'e'
}

function useListVariant(): ListVariant {
  const [params] = useSearchParams()
  return listVariant(params.get('list'))
}

function shortAgo(at: number, now: number): string {
  const mins = Math.max(0, Math.floor((now - at) / 60000))
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function RowTitle({ text, className }: { text: string; className: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, className])
  const node = (
    <span ref={ref} className={className}>
      {text}
    </span>
  )
  if (!cut) return node
  return <Tooltip content={text}>{node}</Tooltip>
}

function ThreadRow({
  board,
  card,
  active,
  variant,
  now,
  onPick
}: {
  board: string
  card: ThreadCard
  active: boolean
  variant: ListVariant
  now: number
  onPick?: () => void
}) {
  const [params] = useSearchParams()
  const list = params.get('list')
  const keep = list === 'a' || list === 'b' || list === 'c' || list === 'd' || list === 'f' ? `?list=${list}` : ''
  const count = (
    <span className="shrink-0 text-xs tabular-nums text-textTertiary" role="img" aria-label={`${card.replies} replies`}>
      {card.replies}
    </span>
  )
  const title = (className: string) => <RowTitle text={card.subject} className={className} />
  const link = (className: string, body: ReactNode) => (
    <Link
      to={`/board/${board}/${card.slug}${keep}`}
      aria-current={active ? 'page' : undefined}
      onClick={onPick ? () => queueMicrotask(onPick) : undefined}
      className={className}
    >
      {body}
    </Link>
  )
  if (variant === 'e') {
    return (
      <li>
        {link(
          cn(
            'flex min-w-0 flex-col overflow-hidden rounded-card border outline-none focus-visible:border-primaryBlue',
            active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
          ),
          <>
            {card.thumb && (
              <span className="block aspect-[8/5] w-full overflow-hidden bg-background">
                <img
                  src={card.thumb}
                  alt=""
                  width={card.thumbW || 160}
                  height={card.thumbH || 100}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </span>
            )}
            <span className="flex items-start gap-2 px-1.5 py-1">
              {title('min-w-0 flex-1 line-clamp-2 text-sm font-normal leading-4 text-textPrimary')}
              {count}
            </span>
          </>
        )}
      </li>
    )
  }
  if (variant === 'f') {
    return (
      <li>
        {link(
          cn(
            'flex min-w-0 flex-col gap-1 rounded-card border p-0.5 outline-none focus-visible:border-primaryBlue',
            active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
          ),
          <>
            {card.thumb ? (
              <span className="block aspect-square w-full overflow-hidden rounded-card bg-background">
                <img
                  src={card.thumb}
                  alt=""
                  width={card.thumbW || 80}
                  height={card.thumbH || 80}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </span>
            ) : (
              <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-card bg-backgroundTertiary p-1 text-center text-xs leading-4 text-textSecondary">
                <span className="line-clamp-4">{card.subject}</span>
              </span>
            )}
            <span className="flex items-start gap-1 px-0.5">
              {title('min-w-0 flex-1 line-clamp-2 text-xs font-normal leading-4 text-textPrimary')}
              {count}
            </span>
          </>
        )}
      </li>
    )
  }
  if (variant === 'b') {
    return (
      <li>
        {link(
          cn(
            'flex h-6 min-w-0 items-center gap-1.5 rounded-control border px-1 outline-none focus-visible:border-primaryBlue',
            active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
          ),
          <>
            <span className="h-5 w-5 shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-background">
              {card.thumb && <img src={card.thumb} alt="" width={card.thumbW} height={card.thumbH} className="h-full w-full object-cover" />}
            </span>
            {title('min-w-0 flex-1 truncate text-xs font-normal text-textPrimary')}
            {card.replies > 0 && count}
          </>
        )}
      </li>
    )
  }
  if (variant === 'c') {
    return (
      <li>
        {link(
          cn(
            'flex min-w-0 flex-col gap-0.5 rounded-control border-l-2 px-1.5 py-1 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue',
            active ? 'border-l-primaryBlue' : 'border-l-transparent hover:bg-backgroundTertiary'
          ),
          <>
            {title('line-clamp-2 text-sm font-normal leading-4 text-textPrimary')}
            <span className="text-xs tabular-nums text-textTertiary">{`${card.replies} · ${shortAgo(card.bumpedAt, now)}`}</span>
          </>
        )}
      </li>
    )
  }
  if (variant === 'd') {
    return (
      <li className="border-b border-primaryStroke last:border-b-0">
        {link(
          cn(
            'flex min-w-0 items-baseline gap-1 rounded-control px-1 py-1 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue',
            active ? 'text-primaryBlue' : 'text-textPrimary'
          ),
          <>
            <span className="shrink-0 font-code text-xs text-textTertiary">{`No.${card.no}`}</span>
            {title('min-w-0 flex-1 truncate text-sm font-normal')}
            <span className="shrink-0 text-xs tabular-nums text-textTertiary">{`(${card.replies})`}</span>
          </>
        )}
      </li>
    )
  }
  return (
    <li>
      {link(
        cn(
          'flex min-w-0 items-start gap-2 rounded-control border px-1.5 py-1 outline-none focus-visible:border-primaryBlue',
          active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
        ),
        <>
          {title('min-w-0 flex-1 line-clamp-2 text-sm font-normal leading-4 text-textPrimary')}
          {count}
        </>
      )}
    </li>
  )
}

function ThreadSidebarList({
  board,
  active,
  currentSlug,
  width,
  onPick
}: {
  board: string
  active: ThreadCard[]
  currentSlug: string
  width?: number
  onPick?: () => void
}) {
  const variant = useListVariant()
  const [now] = useState(() => Date.now())
  const cols = (width ?? 0) >= 360 ? 3 : 2
  return (
    <div className="flex flex-col gap-2">
      <ul
        className={cn(
          variant === 'f' && (cols === 3 ? 'grid grid-cols-3 gap-1.5' : 'grid grid-cols-2 gap-1.5'),
          variant === 'e' && 'flex flex-col gap-2',
          variant !== 'e' && variant !== 'f' && 'flex flex-col',
          (variant === 'b' || variant === 'd') && 'gap-0',
          (variant === 'a' || variant === 'c') && 'gap-0.5'
        )}
      >
        {active.map((card) => (
          <ThreadRow key={card.slug} board={board} card={card} active={card.slug === currentSlug} variant={variant} now={now} onPick={onPick} />
        ))}
      </ul>
    </div>
  )
}

const LIST_W_KEY = 'board.threadListWidth'
const LIST_W_MIN = 200
const LIST_W_MAX = 480
const LIST_W_DEFAULT = 220

function fitListWidth(w: number): number {
  return Math.round(Math.min(LIST_W_MAX, Math.max(LIST_W_MIN, w)))
}

function storedListWidth(): number {
  try {
    const v = Number(localStorage.getItem(LIST_W_KEY))
    if (Number.isFinite(v) && v > 0) return fitListWidth(v)
  } catch {
    return LIST_W_DEFAULT
  }
  return LIST_W_DEFAULT
}

function saveListWidth(w: number) {
  try {
    localStorage.setItem(LIST_W_KEY, String(w))
  } catch {
    return
  }
}

function Head({ board, count, color }: { board: string; count: number; color?: string }) {
  return (
    <div className="flex h-4 shrink-0 items-center gap-1 px-2 text-xs font-semibold uppercase tracking-wider text-textTertiary">
      <span className="min-w-0 flex-1 truncate" style={color ? { color } : undefined}>
        /{board}/ {count}
      </span>
    </div>
  )
}

export function ThreadSidebar({
  board,
  active,
  currentSlug,
  color
}: {
  board: string
  active: ThreadCard[]
  currentSlug: string
  color?: string
}) {
  const [width, setWidth] = useState(storedListWidth)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ id: number; x: number; w: number; now: number } | null>(null)
  const finish = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    document.body.style.removeProperty('user-select')
    document.body.style.removeProperty('cursor')
    setDragging(false)
    const next = fitListWidth(d.now)
    setWidth(next)
    saveListWidth(next)
  }
  return (
    <aside
      id="thread-sidebar"
      aria-label={`/${board}/ threads`}
      style={{ width }}
      className="relative sticky top-[var(--page-top,5.5rem)] hidden max-h-[calc(100dvh-var(--page-top,5.5rem)-1.5rem)] shrink-0 flex-col self-start overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary pt-2 lg:flex"
    >
      <Head board={board} count={active.length} color={color} />
      <nav aria-label="threads" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ThreadSidebarList board={board} active={active} currentSlug={currentSlug} width={width} />
      </nav>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="resize"
        aria-valuemin={LIST_W_MIN}
        aria-valuemax={LIST_W_MAX}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return
          e.preventDefault()
          drag.current = { id: e.pointerId, x: e.clientX, w: width, now: width }
          document.body.style.userSelect = 'none'
          document.body.style.cursor = 'col-resize'
          setDragging(true)
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {
            return
          }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || e.pointerId !== d.id) return
          d.now = fitListWidth(d.w + (e.clientX - d.x))
          setWidth(d.now)
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onKeyDown={(e) => {
          let w: number | null = null
          if (e.key === 'ArrowRight') w = width + 16
          else if (e.key === 'ArrowLeft') w = width - 16
          else if (e.key === 'Home') w = LIST_W_MIN
          else if (e.key === 'End') w = LIST_W_MAX
          if (w === null) return
          e.preventDefault()
          const next = fitListWidth(w)
          setWidth(next)
          saveListWidth(next)
        }}
        className="group/resize absolute inset-y-0 right-0 w-1.5 cursor-col-resize touch-none outline-none"
      >
        <span
          aria-hidden
          className={cn(
            'absolute inset-y-0 right-0 w-px rounded-control transition-opacity duration-150',
            dragging
              ? 'bg-primaryBlue opacity-100'
              : 'bg-primaryStroke opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:bg-primaryBlue group-focus-visible/resize:opacity-100'
          )}
        />
      </div>
    </aside>
  )
}

export function ThreadListSheet({
  board,
  active,
  currentSlug,
  onClose
}: {
  board: string
  active: ThreadCard[]
  currentSlug: string
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const pressedBackdrop = useRef(false)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    focusOnOpen(dialog, '#thread-list-sheet-close')
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  useSheetBack(onClose)

  const close = () => dialogRef.current?.close()
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget
  }
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) close()
  }

  return (
    <dialog
      ref={dialogRef}
      id="thread-list-sheet"
      data-sheet=""
      aria-labelledby="thread-list-sheet-title"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={onClose}
      className={cn(
        'm-auto hidden max-h-[min(560px,calc(100dvh-3rem))] w-[min(420px,calc(100vw-3rem))] flex-col overflow-hidden border border-primaryStroke bg-backgroundSecondary p-5 text-base text-textPrimary backdrop:bg-black/60 open:flex md:rounded-panel',
        SHEET_DIALOG,
        'max-md:max-h-[min(78dvh,calc(var(--vvh,100dvh)-24px))] max-md:overflow-hidden'
      )}
    >
      <SheetGrab onDismiss={close} />
      <div className="relative flex shrink-0 items-center justify-between gap-3">
        <h2 id="thread-list-sheet-title" className="sr-only">
          /{board}/
        </h2>
        <Head board={board} count={active.length} />
        <button id="thread-list-sheet-close" type="button" aria-label="close" onClick={close} className={cn(ICON_BUTTON, SHEET_CLOSE, 'shrink-0')}>
          <RiCloseLine size={14} aria-hidden />
        </button>
      </div>
      <nav aria-label="threads" className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ThreadSidebarList board={board} active={active} currentSlug={currentSlug} onPick={close} />
      </nav>
    </dialog>
  )
}
