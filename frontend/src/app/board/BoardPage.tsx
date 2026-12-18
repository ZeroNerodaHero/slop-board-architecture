import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { BoardHead, NoThreads, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { useNow } from '@/app/board/clock'
import { NewThreadDialog } from '@/app/board/compose'
import { boardColor, useArchive, useThreads } from '@/app/board/data'
import { BoardError } from '@/app/board/failure'
import { boardKind, refusalOf } from '@/app/board/files'
import { imageLoads } from '@/app/board/image'
import { plainSnippet } from '@/app/board/post-format'
import { HideWordsButton, useFilters } from '@/app/board/prefs'
import { ThreadRow } from '@/app/board/thread-row'
import { allows } from '@/contracts/board-filters'
import type { Board, ThreadCard } from '@/contracts/model'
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

function BoardList({ slug, cards, color, total }: { slug: string; cards: ThreadCard[]; color: string; total: number | null }) {
  const now = useNow()
  if (cards.length === 0) return <NoThreads id="board-list-empty" total={total} className="mt-1" />
  return (
    <ul id="board-list" className="min-h-0 flex-1 overflow-y-auto">
      {cards.map((card) => (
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
  )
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
  const slug = board.slug
  const { filters } = useFilters()
  const [composerOpen, setComposerOpen] = useState(false)
  const [seedFile, setSeedFile] = useState<File | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [view, setView] = useState<BoardView>(readView)
  const query = useBoardQuery(slug)
  const threads = useThreads(slug)
  const archive = useArchive(slug, archivedPage)

  const drop = useFileDrop((files) => {
    const first = files.find((file) => boardKind(file))
    const kind = first && boardKind(first)
    if (!first || !kind) {
      setRefused("can't post this file")
      return
    }
    const reason = async () =>
      (await refusalOf(first, kind)) ?? (kind === 'image' && !(await imageLoads(first).then(() => true, () => false)) ? "picture won't open" : null)
    void reason().then((why) => {
      setRefused(why)
      if (why) return
      setSeedFile(first)
      setComposerOpen(true)
    })
  }, 'all')

  const active = threads.cards.filter((card) => allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`))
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
      if (inner.current) inner.current.style.minHeight = ''
      if (scroller.current) scroller.current.scrollTop = 0
      return
    }
    const box = scroller.current
    const bar = toolbar.current
    const body = inner.current
    if (!box || !bar || !body) return
    const need = bar.offsetTop + box.clientHeight
    const top = box.scrollTop
    body.style.minHeight = ''
    const short = body.offsetHeight < need
    if (short) body.style.minHeight = `${need}px`
    box.scrollTop = top
    if (short) box.dataset.short = ''
    else delete box.dataset.short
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
        className={cn('min-h-0 flex-1', open ? 'flex flex-col overflow-hidden' : 'overflow-y-auto overscroll-contain data-[short]:[scrollbar-width:none] data-[short]:[&::-webkit-scrollbar]:hidden')}
      >
      <div ref={inner} className={cn(open && 'flex min-h-0 flex-1 flex-col')}>
      {!open && <BoardHead board={board} archived={archivedPage} />}
      {!open && (
        <div ref={toolbar} id="board-toolbar" className="sticky top-0 z-30 flex items-center gap-2 bg-background pb-2 max-md:gap-2.5 max-md:py-2.5">
          {!archivedPage && <Segmented id="board-view" label="view" options={VIEWS} value={view} onChange={pick} reach className="shrink-0 text-sm" />}
          <HideWordsButton />
          <Button
            id="board-new-thread"
            size="sm"
            variant="outline"
            onClick={() => {
              setSeedFile(null)
              setComposerOpen(true)
            }}
            className={cn('ml-auto shrink-0', drop.over && 'border-primaryBlue text-primaryBlue')}
          >
            {drop.over ? 'drop file' : 'new thread'}
          </Button>
        </div>
      )}
      {listView ? <BoardList slug={slug} cards={shown} color={color} total={threads.failure ? null : threads.cards.length} /> : <div className={cn(open && 'flex min-h-0 flex-1 flex-col')}>{children}</div>}
      </div>
      </div>
      {refused && <BoardError id="board-drop-refused" words={refused} onClose={() => setRefused(null)} />}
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
