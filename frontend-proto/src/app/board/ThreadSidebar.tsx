import { RiChat3Line, RiCloseLine } from '@remixicon/react'
import { type MouseEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import type { ThreadCard } from '@/contracts/model'
import { ICON_BUTTON } from '@/shared-components/live/Collapsible'
import { focusOnOpen, SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { cn } from '@/utils/cn'

const ROW =
  'relative flex h-[calc(2rem+2px)] min-w-0 flex-1 items-center gap-2 rounded-control border px-1 pr-2 outline-none focus-visible:border-primaryBlue max-md:h-[calc(2.5rem+4px)] max-md:py-px'

function ThreadRow({ board, card, active, onPick }: { board: string; card: ThreadCard; active: boolean; onPick?: () => void }) {
  return (
    <li>
      <Link
        to={`/board/${board}/${card.slug}`}
        aria-current={active ? 'page' : undefined}
        onClick={onPick ? () => queueMicrotask(onPick) : undefined}
        className={cn(ROW, active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke')}
      >
        <span className="h-8 w-8 shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-background max-md:h-10 max-md:w-10">
          {card.thumb && <img src={card.thumb} alt="" width={card.thumbW} height={card.thumbH} className="h-full w-full object-cover" />}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-textPrimary">{card.subject}</span>
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs tabular-nums text-textTertiary" role="img" aria-label={`${card.replies} replies`}>
          <RiChat3Line aria-hidden size={12} />
          {card.replies}
        </span>
      </Link>
    </li>
  )
}

function ThreadSidebarList({
  board,
  active,
  currentSlug,
  onPick
}: {
  board: string
  active: ThreadCard[]
  currentSlug: string
  onPick?: () => void
}) {
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-0.5">
        {active.map((card) => (
          <ThreadRow key={card.slug} board={board} card={card} active={card.slug === currentSlug} onPick={onPick} />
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
        <ThreadSidebarList board={board} active={active} currentSlug={currentSlug} />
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
