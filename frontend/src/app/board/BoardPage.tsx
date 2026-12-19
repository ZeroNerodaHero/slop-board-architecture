import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { BoardHead, BoardSearchBox, NoThreads, ROW_HEIGHT, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { NewThreadDialog } from '@/app/board/compose'
import { resumeWaiting } from '@/app/board/drafts'
import { boardColor, useArchive, useThreads } from '@/app/board/data'
import { BoardError } from '@/app/board/failure'
import { boardKind, refusalOf } from '@/app/board/files'
import { imageLoads } from '@/app/board/image'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { ThreadRow } from '@/app/board/thread-row'
import { arrange, useViewPrefs } from '@/app/board/view-prefs'
import { allows } from '@/contracts/board-filters'
import type { Board, ThreadCard } from '@/contracts/model'
import { Button } from '@/shared-components/Button'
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
  tuck = false,
  tools,
  children
}: {
  board: Board
  archivedPage: boolean
  open: boolean
  tuck?: boolean
  tools?: ReactNode
  children: ReactNode
}) {
  const slug = board.slug
  const { filters } = useFilters()
  const [composerOpen, setComposerOpen] = useState(() => resumeWaiting(slug))
  const [seedFile, setSeedFile] = useState<File | null>(null)
  const [resumeFor, setResumeFor] = useState(slug)
  if (resumeFor !== slug) {
    setResumeFor(slug)
    if (resumeWaiting(slug)) {
      setSeedFile(null)
      setComposerOpen(true)
    }
  }
  const [refused, setRefused] = useState<string | null>(null)
  const prefs = useViewPrefs()
  const view = prefs.view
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
  const shown = arrange((archivedPage ? archived : active).filter((card) => threadMatches(query, card)), prefs)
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
          <BoardSearchBox board={slug} />
          {tools}
          <Button
            id="board-new-thread"
            size="sm"
            variant="outline"
            onClick={() => {
              setSeedFile(null)
              setComposerOpen(true)
            }}
            className={cn('w-[102px] shrink-0 whitespace-nowrap px-0 py-0', ROW_HEIGHT, drop.over && 'border-primaryBlue text-primaryBlue')}
          >
            {drop.over ? 'drop file' : 'new thread'}
          </Button>
        </div>
      )}
      {listView ? <BoardList cards={shown} color={color} total={threads.failure ? null : threads.cards.length} /> : <div className={cn(open && 'flex min-h-0 flex-1 flex-col')}>{children}</div>}
      </div>
      </div>
      {refused && <BoardError id="board-drop-refused" words={refused} onClose={() => setRefused(null)} />}
      {composerOpen && (
        <NewThreadDialog
          key={slug}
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
