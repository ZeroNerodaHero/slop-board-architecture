import { RiArrowLeftSLine, RiArrowRightSLine, RiChat3Line, RiCloseLine, RiImageLine } from '@remixicon/react'
import { type MouseEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import type { ThreadCard } from '@/contracts/model'
import { TOOL } from '@/shared-components/about/BlockTools'
import { SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { cn } from '@/utils/cn'

function ThreadRow({
  board,
  card,
  active,
  onPick
}: {
  board: string
  card: ThreadCard
  active: boolean
  onPick?: () => void
}) {
  return (
    <li>
      <Link
        to={`/board/${board}/${card.slug}`}
        aria-current={active ? 'page' : undefined}
        onClick={onPick ? () => queueMicrotask(onPick) : undefined}
        className={cn(
          'flex items-center gap-2.5 rounded-card border p-1.5 transition-colors duration-100 focus-visible:border-primaryBlue focus-visible:outline-none',
          active
            ? 'border-primaryBlue bg-primaryBlue/10'
            : 'border-transparent hover:border-primaryStroke hover:bg-backgroundTertiary'
        )}
      >
        <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-background">
          {card.thumb && (
            <img
              src={card.thumb}
              alt=""
              width={card.thumbW}
              height={card.thumbH}
              className={cn('h-full w-full object-cover', card.archived && 'opacity-70')}
            />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block text-xs font-semibold leading-snug text-textPrimary">{card.subject}</span>
          <span className="mt-1 flex items-center gap-2 text-[11px] tabular-nums text-textTertiary">
            <span className="inline-flex items-center gap-0.5">
              <RiChat3Line aria-hidden size={11} />
              {card.replies}
            </span>
            <span className="inline-flex items-center gap-0.5">
              <RiImageLine aria-hidden size={11} />
              {card.images}
            </span>
            {card.sunk && <span className="text-caution">sunk</span>}
            {card.archived && <span>closed</span>}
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
      <ul className="flex flex-col gap-1">
        {active.map((card) => (
          <ThreadRow key={card.slug} board={board} card={card} active={card.slug === currentSlug} onPick={onPick} />
        ))}
      </ul>
      {archived.length > 0 && (
        <div className="border-t border-primaryStroke pt-2">
          <button
            type="button"
            id="thread-sidebar-archive-toggle"
            aria-expanded={archiveOpen}
            onClick={() => setArchiveOpen((was) => !was)}
            className="flex w-full items-center gap-1.5 rounded-control border border-transparent px-2 py-1.5 text-xs font-semibold text-textSecondary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none max-md:min-h-11"
          >
            <RiArrowRightSLine aria-hidden size={14} className={cn('shrink-0 transition-transform duration-150', archiveOpen && 'rotate-90')} />
            <span>archive</span>
            <span className="ml-auto tabular-nums text-textTertiary">{archived.length}</span>
          </button>
          {archiveOpen && (
            <ul id="thread-sidebar-archive" className="mt-1 flex flex-col gap-1">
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
      className="sticky top-[var(--page-top,5.5rem)] hidden max-h-[calc(100dvh-var(--page-top,5.5rem)-1.5rem)] w-[280px] shrink-0 flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary lg:flex"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-primaryStroke px-3 py-2.5">
        <Link
          to={`/board/${board}`}
          className="inline-flex items-center gap-1 rounded-control border border-transparent px-1.5 py-0.5 text-sm font-semibold text-textPrimary transition-colors duration-100 hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
        >
          <RiArrowLeftSLine aria-hidden size={16} />/{board}/
        </Link>
        <span className="text-xs tabular-nums text-textTertiary">{active.length}</span>
      </div>
      <nav aria-label="threads" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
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
      <div className="flex shrink-0 items-center justify-between gap-3">
        <h2 id="thread-list-sheet-title" className="border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight">
          /{board}/
        </h2>
        <button id="thread-list-sheet-close" type="button" aria-label="close" onClick={onClose} className={cn(TOOL, 'shrink-0')}>
          <RiCloseLine size={14} aria-hidden />
        </button>
      </div>
      <nav aria-label="threads" className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ThreadSidebarList board={board} active={active} archived={archived} currentSlug={currentSlug} onPick={onClose} />
      </nav>
    </dialog>
  )
}
