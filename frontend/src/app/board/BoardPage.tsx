import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { BoardHead, NoThreads, ROW_HEIGHT } from '@/app/board/catalog'
import { boardColor, useArchive, useThreads } from '@/app/board/data'
import { BoardError } from '@/app/board/failure'
import { boardKind, refusalOf } from '@/app/board/files'
import { imageLoads } from '@/app/board/image'
import { NewThreadButton } from '@/app/board/new-thread-button'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { ThreadRow } from '@/app/board/thread-row'
import { arrange, useViewPrefs } from '@/app/board/view-prefs'
import { DeskArea, DeskTitle } from '@/app/search/desk-search'
import { allows } from '@/contracts/board-filters'
import type { Board, ThreadCard } from '@/contracts/model'
import { useFileDrop } from '@/shared-components/FileDrop'
import { MediaView } from '@/shared-components/MediaView'
import { cn } from '@/utils/cn'

const MORE_PX = 600

function BoardList({ cards, color, total }: { cards: ThreadCard[]; color: string; total: number | null }) {
  const [shot, setShot] = useState<string | null>(null)
  if (cards.length === 0) return <NoThreads id="board-list-empty" total={total} className="mt-1" />
  return (
    <>
      <ul id="board-list" className="flex min-h-0 flex-1 flex-col gap-2 pb-6 max-md:gap-1.5">
        {cards.map((card) => (
          <ThreadRow key={card.slug} card={card} color={color} onOpen={setShot} />
        ))}
      </ul>
      {shot && <MediaView items={[{ kind: 'picture', id: shot }]} at={0} onClose={() => setShot(null)} />}
    </>
  )
}

export function BoardColumn({
  board,
  archivedPage,
  open,
  under = false,
  tuck = false,
  tools,
  onCompose,
  children
}: {
  board: Board
  archivedPage: boolean
  open: boolean
  under?: boolean
  tuck?: boolean
  tools?: ReactNode
  onCompose: (file: File | null) => void
  children: ReactNode
}) {
  const slug = board.slug
  const { filters } = useFilters()
  const [refused, setRefused] = useState<string | null>(null)
  const prefs = useViewPrefs()
  const view = prefs.view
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
      if (!why) onCompose(first)
    })
  }, 'all')

  const active = threads.cards.filter((card) => allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`))
  const archived = archive.cards.filter((card) => allows(filters, card.subject))
  const shown = arrange(archivedPage ? archived : active, prefs)
  const scroller = useRef<HTMLDivElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const [title, setTitle] = useState<string | null>(null)
  const covered = !open && title !== null
  const parked = useRef<Record<string, number>>({})
  const placed = useRef<string | null>(null)
  const prev = useRef({ slug, open })
  useLayoutEffect(() => {
    if (open || covered) {
      prev.current = { slug, open: true }
      if (inner.current) inner.current.style.minHeight = ''
      if (open && scroller.current) scroller.current.scrollTop = 0
      return
    }
    const box = scroller.current
    const bar = toolbar.current
    const body = inner.current
    if (!box || !bar || !body) return
    const returning = prev.current.slug === slug && prev.current.open
    if (returning) box.scrollTop = 0
    const need = bar.offsetTop + box.clientHeight
    const top = box.scrollTop
    body.style.minHeight = ''
    const short = body.offsetHeight < need
    if (short) body.style.minHeight = `${need}px`
    box.scrollTop = top
    if (short) box.dataset.short = ''
    else delete box.dataset.short
    prev.current = { slug, open: false }
    if (placed.current !== slug || returning) {
      const saved = parked.current[slug]
      box.scrollTop = returning && saved != null ? saved : bar.offsetTop
      parked.current[slug] = box.scrollTop
      placed.current = slug
    }
  }, [slug, open, covered, shown.length, view])
  const topOfResults = (fresh: boolean) => {
    const start = (results.current?.offsetTop ?? 0) - (toolbar.current?.offsetHeight ?? 0)
    return Math.min(start, (fresh ? parked.current[slug] : scroller.current?.scrollTop) ?? start)
  }
  const loadNext = () => {
    const box = scroller.current
    if (open || covered || !box || !archivedPage || !archive.more || box.scrollHeight - box.scrollTop - box.clientHeight >= MORE_PX) return
    void archive.next()
  }
  useEffect(loadNext, [archive.pages, archive.more])
  const color = boardColor(board.hue)
  const listView = view === 'list' && !archivedPage && !open

  return (
    <div
      inert={under}
      className={cn('relative flex h-full min-h-0 min-w-0 flex-col', under && 'isolate', open ? 'shrink-0 max-lg:hidden' : 'flex-1', tuck && 'max-md:hidden')}
      {...(!open ? drop.handlers : undefined)}
    >
      <div
        ref={scroller}
        data-desk-scroll=""
        onScroll={() => {
          const box = scroller.current
          if (open || covered || !box) return
          parked.current[slug] = box.scrollTop
          loadNext()
        }}
        className={cn('min-h-0 flex-1', open ? 'flex flex-col overflow-hidden' : covered ? 'overflow-y-scroll' : 'overflow-y-auto', !open && 'overscroll-contain data-[short]:[scrollbar-width:none] data-[short]:[&::-webkit-scrollbar]:hidden')}
      >
      <div ref={inner} className={cn(open && 'flex min-h-0 flex-1 flex-col')}>
      {!open && <BoardHead board={board} archived={archivedPage} />}
      {!open && (
        <div ref={toolbar} id="board-toolbar" className="sticky top-0 z-30 flex items-center justify-end gap-2 bg-background pb-2">
          {covered ? <DeskTitle title={title} /> : tools}
          <NewThreadButton dropping={drop.over} onClick={() => onCompose(null)} className={cn('w-[34px] max-md:w-11', ROW_HEIGHT)} />
        </div>
      )}
      <div className={covered ? 'hidden' : 'contents'}>
      {listView ? <BoardList cards={shown} color={color} total={threads.failure ? null : threads.cards.length} /> : <div className={cn(open && 'flex min-h-0 flex-1 flex-col')}>{children}</div>}
      </div>
      <div ref={results}>{!open && <DeskArea page={board} covered={covered} top={topOfResults} onTitle={setTitle} />}</div>
      </div>
      </div>
      {refused && <BoardError id="board-drop-refused" words={refused} onClose={() => setRefused(null)} />}
    </div>
  )
}
