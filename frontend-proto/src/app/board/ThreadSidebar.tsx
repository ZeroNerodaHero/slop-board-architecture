import { RiArrowLeftSLine, RiArrowRightSLine, RiChat3Line, RiCloseLine, RiImageLine } from '@remixicon/react'
import { type MouseEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import type { ThreadCard } from '@/contracts/model'
import { TOOL } from '@/shared-components/about/BlockTools'
import { SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { cn } from '@/utils/cn'

const ROW =
  'relative flex h-[calc(2rem+2px)] min-w-0 flex-1 items-center gap-2 rounded-control border border-transparent outline-none hover:border-primaryStroke focus-visible:border-primaryBlue max-md:h-[calc(2.5rem+4px)] max-md:py-px'

function ThreadRow({ board, card, active, onPick }: { board: string; card: ThreadCard; active: boolean; onPick?: () => void }) {
  return (
    <li>
      <Link
        to={`/board/${board}/${card.slug}`}
        aria-current={active ? 'page' : undefined}
        onClick={onPick ? () => queueMicrotask(onPick) : undefined}
        className={cn(ROW, active && 'border-primaryBlue')}
      >
        <span className="h-8 w-8 shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-background max-md:h-10 max-md:w-10">
          {card.thumb && <img src={card.thumb} alt="" width={card.thumbW} height={card.thumbH} className="h-full w-full object-cover" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center overflow-hidden">
          <span className="truncate text-sm font-semibold leading-4 text-textPrimary">{card.subject}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] leading-3 text-textTertiary">
            <span className="min-w-0 flex-1 truncate">{card.excerpt}</span>
            {card.sunk && <span className="shrink-0 text-caution">sunk</span>}
            {card.archived && <span className="shrink-0">closed</span>}
            <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
              <RiChat3Line aria-hidden size={11} />
              {card.replies}
            </span>
            <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
              <RiImageLine aria-hidden size={11} />
              {card.images}
            </span>
          </span>
        </span>
      </Link>
    </li>
  )
}

function ThreadSidebarList({
  board,
  active,
  archived,
  currentSlug,
  onPick
}: {
  board: string
  active: ThreadCard[]
  archived: ThreadCard[]
  currentSlug: string
  onPick?: () => void
}) {
  const [archiveOpen, setArchiveOpen] = useState(() => archived.some((item) => item.slug === currentSlug))
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-0.5">
        {active.map((card) => (
          <ThreadRow key={card.slug} board={board} card={card} active={card.slug === currentSlug} onPick={onPick} />
        ))}
      </ul>
      {archived.length > 0 && (
        <div className="border-t border-primaryStroke pt-1">
          <button
            type="button"
            id="thread-sidebar-archive-toggle"
            aria-expanded={archiveOpen}
            onClick={() => setArchiveOpen((was) => !was)}
            className="flex h-4 w-full items-center gap-1 rounded-control border border-transparent px-1 text-xs font-semibold uppercase tracking-wider text-textTertiary outline-none hover:text-textPrimary focus-visible:border-primaryBlue max-md:h-8"
          >
            <RiArrowRightSLine aria-hidden size={14} className={cn('shrink-0 transition-transform duration-150', archiveOpen && 'rotate-90')} />
            <span>archive</span>
            <span className="ml-auto tabular-nums">{archived.length}</span>
          </button>
          {archiveOpen && (
            <ul id="thread-sidebar-archive" className="mt-0.5 flex flex-col gap-0.5">
              {archived.map((card) => (
                <ThreadRow key={card.slug} board={board} card={card} active={card.slug === currentSlug} onPick={onPick} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function Head({ board, count }: { board: string; count: number }) {
  return (
    <div className="flex h-4 shrink-0 items-center gap-1 px-2 text-xs font-semibold uppercase tracking-wider text-textTertiary">
      <Link
        to={`/board/${board}`}
        className="flex min-w-0 flex-1 items-center gap-0.5 rounded-control border border-transparent outline-none hover:text-textPrimary focus-visible:border-primaryBlue"
      >
        <RiArrowLeftSLine aria-hidden size={14} />
        <span className="truncate">/{board}/</span>
      </Link>
      <span className="shrink-0 tabular-nums">{count}</span>
    </div>
  )
}

export function ThreadSidebar({
  board,
  active,
  archived,
  currentSlug
}: {
  board: string
  active: ThreadCard[]
  archived: ThreadCard[]
  currentSlug: string
}) {
  return (
    <aside
      id="thread-sidebar"
      aria-label={`/${board}/ threads`}
      className="sticky top-[var(--page-top,5.5rem)] hidden max-h-[calc(100dvh-var(--page-top,5.5rem)-1.5rem)] w-[280px] shrink-0 flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary pt-2 lg:flex"
    >
      <Head board={board} count={active.length} />
      <div className="mx-2 mt-2 h-px bg-primaryStroke" />
      <nav aria-label="threads" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
        <ThreadSidebarList board={board} active={active} archived={archived} currentSlug={currentSlug} />
      </nav>
    </aside>
  )
}

export function ThreadListSheet({
  board,
  active,
  archived,
  currentSlug,
  onClose
}: {
  board: string
  active: ThreadCard[]
  archived: ThreadCard[]
  currentSlug: string
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const pressedBackdrop = useRef(false)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  useSheetBack(onClose)

  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget
  }
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) onClose()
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
      <SheetGrab onDismiss={onClose} />
      <div className="relative flex shrink-0 items-center justify-between gap-3">
        <h2 id="thread-list-sheet-title" className="sr-only">
          /{board}/
        </h2>
        <Head board={board} count={active.length} />
        <button id="thread-list-sheet-close" type="button" aria-label="close" onClick={onClose} className={cn(TOOL, 'shrink-0')}>
          <RiCloseLine size={14} aria-hidden />
        </button>
      </div>
      <nav aria-label="threads" className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ThreadSidebarList board={board} active={active} archived={archived} currentSlug={currentSlug} onPick={onClose} />
      </nav>
    </dialog>
  )
}
