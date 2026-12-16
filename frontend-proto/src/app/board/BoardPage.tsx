import { cloneElement, isValidElement, type ReactElement, type ReactNode, useState } from 'react'
import { Link, Navigate, useMatch, useParams } from 'react-router-dom'

import { boardSnapClass, BoardHead, BoardTitle, CatalogGrid, useBoardBanner } from '@/app/board/catalog'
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
  motion,
  children
}: {
  slug: string
  archivedPage: boolean
  open: boolean
  motion: boolean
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
  const banner = useBoardBanner(slug, true)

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

  if (!board) return <Navigate to="/" replace />
  const lists = getThreads(slug)
  const active = lists.active.filter((card) => kept(filters, slug, `${card.subject} ${card.excerpt}`))
  const archived = lists.archived.filter((card) => kept(filters, slug, card.subject))
  const shown = archivedPage ? archived : active
  const postCount = shown.reduce((sum, card) => sum + card.replies + 1, 0)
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
      className={cn('relative flex h-full min-h-0 min-w-0 flex-col', open ? 'shrink-0 max-lg:hidden' : 'flex-1')}
      style={motion ? { viewTransitionName: 'board-rail' } : undefined}
      {...(!open ? drop.handlers : undefined)}
    >
      {!open && !mobile && <BoardHead board={board} banner={banner} threads={shown.length} posts={postCount} archived={archivedPage} />}
      {!open && (
        <div className="mb-2 flex items-center gap-2">
          <span className="mr-1 shrink-0 text-sm font-semibold" style={{ color: `rgb(${board.accent.join(' ')})` }}>
            /{board.title}/
          </span>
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
            className={cn(drop.over && 'border-primaryBlue text-primaryBlue', dropBad && 'border-decrease motion-safe:animate-shake')}
          >
            {drop.over ? 'drop image' : 'new thread'}
          </Button>
          {!archivedPage && <Segmented id="board-view" label="view" options={VIEWS} value={view} onChange={pick} className="text-sm" />}
          {mobile && !archivedPage && (
            <Link
              to={`/board/${board.slug}/archive`}
              className="inline-flex h-11 items-center rounded-control border border-primaryStroke bg-backgroundSecondary px-2.5 text-xs font-semibold text-textSecondary outline-none focus-visible:border-primaryBlue"
            >
              archive
            </Link>
          )}
          <HideWordsButton />
        </div>
      )}
      <div className={cn('flex min-h-0 flex-1 flex-col', listView && 'hidden')}>
        {isValidElement(children) ? cloneElement(children as ReactElement<{ named?: boolean }>, { named: !listView && motion }) : children}
      </div>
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
  const banner = useBoardBanner(slug, false)
  if (!board) return <Navigate to="/" replace />
  return (
    <PageFrame wide shell noGoLive boardHead title={<BoardTitle board={board} banner={banner} />} titleId="board-title">
      <div data-landing="room" className={boardSnapClass()}>
        <BoardColumn slug={slug} archivedPage={archivedPage} open={false} motion={false}>
          <CatalogGrid id="board-catalog" cards={[]} accent={board.accent} />
        </BoardColumn>
      </div>
    </PageFrame>
  )
}
