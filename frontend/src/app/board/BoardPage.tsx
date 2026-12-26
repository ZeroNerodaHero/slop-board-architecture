import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { type BoardCards, type DrawnCard, useMarkWords } from '@/app/board/board-search'
import { BoardHead, NoThreads } from '@/app/board/catalog'
import { boardColor, useArchive } from '@/app/board/data'
import { failureOf } from '@/app/board/failure'
import { ThreadRow } from '@/app/board/thread-row'
import { useViewPrefs } from '@/app/board/view-prefs'
import { Failed } from '@/app/home/phone-lists'
import { MoreRow } from '@/app/search/search-lists'
import type { Board } from '@/contracts/model'
import { MediaView } from '@/shared-components/MediaView'
import { cn } from '@/utils/cn'
import { counted } from '@/utils/count'

const MORE_PX = 600

function BoardList({ list, drawn, color, total }: { list: BoardCards; drawn: DrawnCard[]; color: string; total: number | null }) {
  const wordsFor = useMarkWords(list.words, 16)
  const [shot, setShot] = useState<string | null>(null)
  return (
    <>
      {list.cards.length === 0 && <NoThreads id="board-list-empty" total={total} search={list} className="mt-1" />}
      {drawn.length > 0 && (
        <ul id="board-list" className="flex min-h-0 flex-1 flex-col gap-2 pb-6 max-md:gap-1.5">
          {drawn.map(({ card, hidden }) => (
            <li key={card.slug} hidden={hidden}>
              <ThreadRow card={card} hidden={hidden} color={color} words={wordsFor({ card, hidden })} onOpen={setShot} />
            </li>
          ))}
        </ul>
      )}
      {shot && <MediaView items={[{ kind: 'picture', id: shot }]} at={0} onClose={() => setShot(null)} />}
    </>
  )
}

function Told({ words }: { words: string }) {
  const line = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (line.current) line.current.textContent = words
  }, [words])
  return <p ref={line} role="status" className="sr-only" />
}

interface Spot {
  rest?: number
  found?: { words: string; top: number }
}

export function BoardColumn({
  board,
  place,
  list,
  drawn,
  grow,
  total,
  archivedPage,
  open,
  tuck = false,
  children
}: {
  board: Board
  place: string
  list: BoardCards
  drawn: DrawnCard[]
  grow: (() => void) | null
  total: number | null
  archivedPage: boolean
  open: boolean
  tuck?: boolean
  children: ReactNode
}) {
  const slug = board.slug
  const prefs = useViewPrefs()
  const view = prefs.view
  const archive = useArchive(slug, archivedPage)

  const scroller = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const { words } = list
  const spots = useRef<Record<string, Spot>>({})
  const seen = useRef(0)
  const start = useRef(0)
  const placed = useRef<string | null>(null)
  const prev = useRef({ slug, open, words })
  const restShort = useRef<{ place: string; short: boolean } | null>(null)
  const keep = () => {
    const box = scroller.current
    if (open || !box) return
    seen.current = box.scrollTop
    const spot = (spots.current[place] ??= {})
    if (words) spot.found = { words, top: box.scrollTop }
    else spot.rest = box.scrollTop
  }
  useLayoutEffect(() => {
    const was = prev.current
    prev.current = { slug, open, words }
    const box = scroller.current
    const body = inner.current
    if (open) {
      if (body) body.style.minHeight = ''
      if (box) box.scrollTop = 0
      return
    }
    const top = first.current
    if (!box || !top || !body) return
    const returning = was.slug === slug && was.open
    const typed = was.words !== words
    const known = placed.current === slug
    const spot = (spots.current[place] ??= {})
    const stays = known && !returning && !typed
    const height = top.offsetHeight
    if (!stays) start.current = top.offsetTop
    const least = `${start.current + box.clientHeight}px`
    const short = height < box.clientHeight
    if (body.style.minHeight !== least) body.style.minHeight = least
    if (!words) restShort.current = { place, short }
    const bare = restShort.current?.place === place ? restShort.current.short : short
    if (bare !== 'short' in box.dataset) box.toggleAttribute('data-short', bare)
    if (stays) return
    const from = known && !returning ? Math.min(start.current, seen.current) : start.current
    const kept = words ? (spot.found?.words === words ? spot.found.top : undefined) : spot.rest
    const to = (known ? kept : undefined) ?? from
    if (box.scrollTop !== to) box.scrollTop = to
    placed.current = slug
    keep()
  }, [slug, place, open, words, list.cards.length, view])
  const loadNext = () => {
    const box = scroller.current
    if (open || !box || box.scrollHeight - box.scrollTop - box.clientHeight >= MORE_PX) return
    if (grow) grow()
    else if (list.more) list.next()
    else if (archivedPage && !words && archive.more) void archive.next()
  }
  useEffect(loadNext, [archive.pages, archive.more, grow, list.more, list.cards.length, open])
  const color = boardColor(board.hue)
  const listView = view === 'list' && !archivedPage && !open

  return (
    <div
      className={cn('relative flex h-full min-h-0 min-w-0 flex-col', open ? 'shrink-0 max-lg:hidden' : 'flex-1', tuck && 'max-md:hidden')}
    >
      <div
        ref={scroller}
        data-desk-scroll=""
        onScroll={() => {
          keep()
          loadNext()
        }}
        className={cn('min-h-0 flex-1', open ? 'flex flex-col overflow-hidden' : 'overflow-y-auto', !open && 'overscroll-contain data-[short]:[scrollbar-width:none] data-[short]:[&::-webkit-scrollbar]:hidden')}
      >
      <div ref={inner} className={cn(open && 'flex min-h-0 flex-1 flex-col')}>
      {!open && <BoardHead board={board} archived={archivedPage} />}
      {!open && <Told words={!words || list.waiting ? '' : list.cards.length === 0 ? 'no threads found' : counted(list.cards.length, 'thread', 'threads')} />}
      <div ref={first} id="board-threads" className={open ? 'contents' : undefined}>
      {listView ? <BoardList list={list} drawn={drawn} color={color} total={total} /> : <div className={cn(open && 'flex min-h-0 flex-1 flex-col')}>{children}</div>}
      {!open && !!list.failure && <Failed id="search-failed" words={failureOf(list.failure) ?? 'search did not load'} retry={list.retry} />}
      {!open && list.growing && <MoreRow broken={list.broken} next={list.next} />}
      </div>
      </div>
      </div>
    </div>
  )
}
