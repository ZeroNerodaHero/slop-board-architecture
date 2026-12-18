import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { BoardHead, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { useNow } from '@/app/board/clock'
import { NewThreadDialog } from '@/app/board/compose'
import { boardColor, useArchive, useThreads } from '@/app/board/data'
import { boardKind, refusalOf } from '@/app/board/files'
import { imageLoads } from '@/app/board/image'
import { HideWordsButton, useFilters } from '@/app/board/prefs'
import { ThreadRow } from '@/app/board/thread-row'
import { allows } from '@/contracts/board-filters'
import type { Board } from '@/contracts/model'
import { useIsMobile } from '@/infra/mobile'
import { Button } from '@/shared-components/Button'
import { useFileDrop } from '@/shared-components/FileDrop'
import { Segmented } from '@/shared-components/Segmented'
import { cn } from '@/utils/cn'

const VIEW_KEY = 'boards:view'
const MORE_PX = 600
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
  board,
  archivedPage,
  open,
  tuck = false,
  children
}: {
  board: Board
  archivedPage: boolean
  open: boolean
  tuck?: boolean
  children: ReactNode
}) {
  const mobile = useIsMobile()
  const slug = board.slug
  const now = useNow()
  const { filters } = useFilters()
  const [composerOpen, setComposerOpen] = useState(false)
  const [seedFile, setSeedFile] = useState<File | null>(null)
  const [dropBad, setDropBad] = useState(false)
  const [view, setView] = useState<BoardView>(readView)
  const query = useBoardQuery(slug)
  const threads = useThreads(slug)
  const archive = useArchive(slug, archivedPage)

  const drop = useFileDrop((files) => {
    const first = files.find((file) => boardKind(file))
    const kind = first && boardKind(first)
    if (!first || !kind) return
    const usable = async () => !(await refusalOf(first, kind)) && (kind !== 'image' || (await imageLoads(first).then(() => true, () => false)))
    void usable().then((ok) => {
      setDropBad(!ok)
      if (!ok) return
      setSeedFile(first)
      setComposerOpen(true)
    })
  })

  const active = threads.cards.filter((card) => allows(filters, `${card.subject} ${card.excerpt}`))
  const archived = archive.cards.filter((card) => allows(filters, card.subject))
  const shown = (archivedPage ? archived : active).filter((card) => threadMatches(query, card))
  const scroller = useRef<HTMLDivElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const parked = useRef<Record<string, number>>({})
  const placed = useRef<string | null>(null)
  const prev = useRef({ slug, open })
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
    const returning = prev.current.slug === slug && prev.current.open
    prev.current = { slug, open: false }
    if (placed.current !== slug || returning) {
      const saved = parked.current[slug]
      box.scrollTop = returning && saved != null ? saved : bar.offsetTop
      parked.current[slug] = box.scrollTop
      placed.current = slug
    }
  }, [slug, open, shown.length, view])
  const loadNext = () => {
    const box = scroller.current
    if (open || !box || !archivedPage || !archive.more || box.scrollHeight - box.scrollTop - box.clientHeight >= MORE_PX) return
    void archive.next()
  }
  useEffect(loadNext, [archive.pages, archive.more])
  const color = boardColor(board.hue)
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
          const box = scroller.current
          if (open || !box) return
          parked.current[slug] = box.scrollTop
          loadNext()
        }}
        className={cn('min-h-0 flex-1', open ? 'flex flex-col overflow-hidden' : 'overflow-y-auto overscroll-contain')}
      >
      <div ref={inner} className={cn(open && 'flex min-h-0 flex-1 flex-col')}>
      {!open && <BoardHead board={board} archived={archivedPage} />}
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
            onClick={() => {
              setDropBad(false)
              setSeedFile(null)
              setComposerOpen(true)
            }}
            className={cn('ml-auto shrink-0', drop.over && 'border-primaryBlue text-primaryBlue', dropBad && 'border-decrease')}
          >
            {drop.over ? 'drop image' : 'new thread'}
          </Button>
        </div>
      )}
      <div className={cn(open ? 'flex min-h-0 flex-1 flex-col' : '', listView && 'hidden')}>{children}</div>
      {listView && (
        <ul id="board-list" className="min-h-0 flex-1 overflow-y-auto">
          {shown.map((card) => (
            <ThreadRow
              key={card.slug}
              href={`/board/${slug}/${card.slug}`}
              at={card.bumpedAt}
              now={now}
              subject={card.subject}
              body={card.excerpt}
              thumb={card.thumb}
              replies={card.replies}
              color={color}
            />
          ))}
        </ul>
      )}
      </div>
      </div>
      {composerOpen && (
        <NewThreadDialog
          board={slug}
          boardTitle={board.title}
          postMax={board.postMax ?? 2000}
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
