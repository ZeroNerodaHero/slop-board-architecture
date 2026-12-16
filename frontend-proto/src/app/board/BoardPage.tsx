import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { Link, Navigate, useMatch, useParams } from 'react-router-dom'

import { boardSnapClass, BoardHead, BoardTitle, CatalogGrid, SQUASH_MS, boardMotion, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { useNow } from '@/app/board/clock'
import { NewThreadDialog } from '@/app/board/compose'
import { boardKind } from '@/app/board/files'
import { readPostImage } from '@/app/board/image'
import { HideWordsButton, kept, useFilters } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { StreamRow } from '@/app/board/stream-row'
import { getThreads } from '@/contracts/get-threads'
import { BOARDS } from '@/contracts/model'
import { useIsMobile } from '@/infra/mobile'
import { Button } from '@/shared-components/Button'
import { useFileDrop } from '@/shared-components/FileDrop'
import { PageFrame } from '@/shared-components/PageFrame'
import { Segmented } from '@/shared-components/Segmented'
import { cn } from '@/utils/cn'

const VIEW_KEY = 'boards:view'
type BoardView = 'catalog' | 'list'

const VIEWS = [
  { value: 'catalog', label: 'catalog', id: 'board-view-catalog' },
  { value: 'list', label: 'list', id: 'board-view-list' }
] as const

function readView(): BoardView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'catalog'
  } catch {
    return 'catalog'
  }
}

export function BoardColumn({
  slug,
  archivedPage,
  open,
  tuck = false,
  children
}: {
  slug: string
  archivedPage: boolean
  open: boolean
  tuck?: boolean
  children: ReactNode
}) {
  const mobile = useIsMobile()
  const board = BOARDS.find((item) => item.slug === slug)
  useBoardVersion()
  const now = useNow()
  const { filters } = useFilters()
  const [composerOpen, setComposerOpen] = useState(false)
  const [seedFile, setSeedFile] = useState<File | null>(null)
  const [dropBad, setDropBad] = useState(false)
  const [view, setView] = useState<BoardView>(readView)
  const query = useBoardQuery(slug)

  const drop = useFileDrop((files) => {
    const first = files.find((file) => boardKind(file))
    if (!first) return
    if (boardKind(first) !== 'image') {
      setDropBad(false)
      setSeedFile(first)
      setComposerOpen(true)
      return
    }
    readPostImage(first).then(
      (next) => {
        URL.revokeObjectURL(next.src)
        setDropBad(false)
        setSeedFile(first)
        setComposerOpen(true)
      },
      () => setDropBad(true)
    )
  })

  const lists = getThreads(slug)
  const active = lists.active.filter((card) => kept(filters, slug, `${card.subject} ${card.excerpt}`))
  const archived = lists.archived.filter((card) => kept(filters, slug, card.subject))
  const shown = (archivedPage ? archived : active).filter((card) => threadMatches(query, card))
  const postCount = shown.reduce((sum, card) => sum + card.replies + 1, 0)
  const scroller = useRef<HTMLDivElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const parked = useRef<Record<string, number>>({})
  const placed = useRef<string | null>(null)
  const prev = useRef({ slug, open })
  const later = useRef(0)
  useLayoutEffect(() => {
    if (open) {
      prev.current = { slug, open: true }
      return
    }
    const box = scroller.current
    const bar = toolbar.current
    const body = inner.current
    if (!box || !bar || !body) return
    const need = bar.offsetTop + box.clientHeight
    if (body.offsetHeight < need) body.style.minHeight = `${need}px`
    const back = prev.current.slug === slug && prev.current.open
    prev.current = { slug, open: false }
    const apply = () => {
      if (back && parked.current[slug] != null) box.scrollTop = parked.current[slug]
      else if (!back && placed.current !== slug) {
        box.scrollTop = bar.offsetTop
        parked.current[slug] = box.scrollTop
        placed.current = slug
      }
    }
    window.clearTimeout(later.current)
    if (back && boardMotion()) {
      later.current = window.setTimeout(apply, SQUASH_MS)
      return
    }
    apply()
  }, [slug, open, shown.length, view])
  if (!board) return <Navigate to="/" replace />
  const pick = (next: BoardView) => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      return
    }
  }
  const listView = view === 'list' && !archivedPage && !open

  return (
    <div
      className={cn('relative flex h-full min-h-0 min-w-0 flex-col', open ? 'shrink-0 max-lg:hidden' : 'flex-1', tuck && 'max-md:hidden')}
      {...(!open ? drop.handlers : undefined)}
    >
      <div
        ref={scroller}
        onScroll={() => {
          if (!open && scroller.current) parked.current[slug] = scroller.current.scrollTop
        }}
        className={cn('min-h-0 flex-1', open ? 'flex flex-col overflow-hidden' : 'overflow-y-auto overscroll-contain')}
      >
      <div ref={inner} className={cn(open && 'flex min-h-0 flex-1 flex-col')}>
      {!open && <BoardHead board={board} threads={shown.length} posts={postCount} archived={archivedPage} />}
      {!open && (
        <div ref={toolbar} id="board-toolbar" className="sticky top-0 z-30 flex items-center gap-2 bg-background pb-2 max-md:gap-1">
          {!archivedPage && <Segmented id="board-view" label="view" options={VIEWS} value={view} onChange={pick} className="shrink-0 text-sm" />}
          <HideWordsButton />
          {mobile && !archivedPage && (
            <Link
              to={`/board/${board.slug}/archive`}
              className="inline-flex h-11 shrink-0 items-center rounded-control border border-primaryStroke bg-backgroundSecondary px-2.5 text-xs font-semibold text-textSecondary outline-none focus-visible:border-primaryBlue"
            >
              archive
            </Link>
          )}
          <Button
            id="board-new-thread"
            size="sm"
            variant="outline"
            aria-invalid={dropBad || undefined}
            onAnimationEnd={() => setDropBad(false)}
            onClick={() => {
              setDropBad(false)
              setSeedFile(null)
              setComposerOpen(true)
            }}
            className={cn('ml-auto shrink-0', drop.over && 'border-primaryBlue text-primaryBlue', dropBad && 'border-decrease motion-safe:animate-shake')}
          >
            {drop.over ? 'drop image' : 'new thread'}
          </Button>
        </div>
      )}
      <div className={cn(open ? 'flex min-h-0 flex-1 flex-col' : '', listView && 'hidden')}>{children}</div>
      {listView && (
        <ul id="board-list" className="min-h-0 flex-1 overflow-y-auto">
          {shown.map((card) => (
            <StreamRow
              key={card.slug}
              href={`/board/${slug}/${card.slug}`}
              at={card.bumpedAt}
              now={now}
              subject={card.subject}
              body={card.excerpt}
              thumb={card.thumb ? { src: card.thumb, w: card.thumbW, h: card.thumbH } : null}
              replies={card.replies}
              color={`rgb(${board.accent.join(' ')})`}
            />
          ))}
        </ul>
      )}
      </div>
      </div>
      {composerOpen && (
        <NewThreadDialog
          board={slug}
          initialFile={seedFile}
          onClose={() => {
            setComposerOpen(false)
            setSeedFile(null)
          }}
        />
      )}
    </div>
  )
}

export function BoardPage() {
  const { board: slug = '' } = useParams()
  const archivedPage = !!useMatch('/board/:board/archive')
  const board = BOARDS.find((item) => item.slug === slug)
  if (!board) return <Navigate to="/" replace />
  return (
    <PageFrame wide shell noGoLive boardHead title={<BoardTitle board={board} />} titleId="board-title">
      <div data-landing="room" className={boardSnapClass()}>
        <BoardColumn slug={slug} archivedPage={archivedPage} open={false}>
          <CatalogGrid id="board-catalog" cards={[]} accent={board.accent} />
        </BoardColumn>
      </div>
    </PageFrame>
  )
}
