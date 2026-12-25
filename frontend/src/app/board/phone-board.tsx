import { RiArrowLeftSLine, RiLockLine, RiPushpinLine, RiSearchLine } from '@remixicon/react'
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router-dom'

import { BoardSearchBox, NoThreads, OpText, setBoardQuery, threadMatches, useBoardQuery } from '@/app/board/catalog'
import { LastPost } from '@/app/board/clock'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { NewThreadButton } from '@/app/board/new-thread-button'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { allows } from '@/contracts/board-filters'
import type { Board, ThreadCard } from '@/contracts/model'
import { usePhoneBack } from '@/infra/back-trail'
import { shouldIgnore } from '@/infra/save-shortcut'
import { Button } from '@/shared-components/Button'
import { useSheetBack } from '@/shared-components/MobileSheet'
import { PhoneBar } from '@/shared-components/PhoneBar'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { shortCount } from '@/utils/count'

const MORE_PX = 600
const BONES = 7
const KEEP = 50
const ROW = 'flex min-h-[88px] w-full gap-2.5 border-b border-primaryStroke p-2.5'

const tops = new Map<string, number>()

function park(place: string, top: number) {
  tops.delete(place)
  tops.set(place, top)
  const oldest = tops.keys().next().value
  if (tops.size > KEEP && oldest !== undefined) tops.delete(oldest)
}

const ROUND = "relative mx-1 mb-[5px] size-9 shrink-0 px-0 py-0 after:absolute after:-inset-[5px] after:content-[''] max-md:min-h-9"
const FIELD = 'phone-board-search'
const OPENER = 'board-search-open'

const focus = (id: string) => document.getElementById(id)?.focus({ preventScroll: true })

function useSearching(slug: string) {
  const words = useBoardQuery(slug)
  const [asked, setAsked] = useState(false)
  const searching = asked || words !== ''
  const close = () => {
    flushSync(() => {
      setBoardQuery(slug, '')
      setAsked(false)
    })
    focus(OPENER)
  }
  const open = () => {
    flushSync(() => setAsked(true))
    focus(FIELD)
  }
  useSheetBack(close, searching, true)
  return { searching, open, close }
}

function SearchRow({ board, onClose }: { board: Board; onClose: () => void }) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (shouldIgnore(e.nativeEvent)) return
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.target.blur()
  }
  return (
    <div role="search" onKeyDown={onKeyDown} className="relative flex h-full min-w-0 flex-1 items-center pb-[5px] pr-1">
      <h1 id="board-title" className="sr-only">{`/${board.slug}/`}</h1>
      <button
        id="board-search-close"
        type="button"
        aria-label="close search"
        onClick={onClose}
        className="flex size-11 shrink-0 items-center rounded-control pl-2 text-textTertiary active:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
      >
        <RiArrowLeftSLine aria-hidden size={20} />
      </button>
      <BoardSearchBox board={board.slug} id={FIELD} />
    </div>
  )
}

export function PhoneBoardBar({ slug, board, archive, onCompose }: { slug: string; board: Board | null; archive: boolean; onCompose: () => void }) {
  const back = usePhoneBack()
  const { searching, open, close } = useSearching(slug)
  return (
    <PhoneBar
      back={back}
      name={board && `/${board.slug}/`}
      color={board ? boardColor(board.hue) : undefined}
      titleId="board-title"
      tag={archive ? 'archive' : undefined}
      search={board && searching ? <SearchRow board={board} onClose={close} /> : undefined}
    >
      <Tooltip content="search" hideOnPress>
        <Button id={OPENER} size="sm" aria-label="search" disabled={!board} onClick={open} className={ROUND}>
          <RiSearchLine aria-hidden size={18} />
        </Button>
      </Tooltip>
      {!archive && (
        <NewThreadButton disabled={!board} onClick={onCompose} className={ROUND} />
      )}
    </PhoneBar>
  )
}

function RowBones() {
  return (
    <Skeleton id="board-skeleton-grid">
      {Array.from({ length: BONES }, (_, i) => (
        <div key={i} className={ROW}>
          <Bone className="h-[68px] w-[68px] shrink-0 rounded-card" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Bone className="h-4 w-2/3" />
            <Bone className="h-4 w-full" />
            <Bone className="mt-auto h-3 w-1/2" />
          </span>
        </div>
      ))}
    </Skeleton>
  )
}

export function PhoneBoardBones() {
  return (
    <div className="h-full overflow-hidden">
      <RowBones />
    </div>
  )
}

function Row({ card }: { card: ThreadCard }) {
  return (
    <li>
      <Link
        to={`/board/${card.board}/${card.slug}`}
        preventScrollReset
        className={`${ROW} rounded-control hover:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue bubble:rounded-none`}
      >
        {(card.thumb || card.video) && (
          <span className="relative block h-[68px] w-[68px] shrink-0 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary">
            <LeadThumb src={card.thumb} video={card.video} side={160} mark="sm" />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="text-[15px] font-bold leading-[1.2] [overflow-wrap:anywhere]">{card.subject || `no.${card.opNum}`}</span>
          <span className="line-clamp-2 text-[13px] leading-[1.42] text-textSecondary [overflow-wrap:anywhere]">
            <OpText text={card.opText ?? card.excerpt} />
          </span>
          <span className="mt-auto flex min-w-0 items-center gap-1.5 whitespace-nowrap font-code text-[10.5px] leading-[14px] tabular-nums text-textTertiary">
            {card.sticky && <RiPushpinLine role="img" aria-label="pinned" size={11} className="shrink-0 text-caution" />}
            {card.closed && <RiLockLine role="img" aria-label="locked" size={11} className="shrink-0 text-decrease" />}
            <span className="shrink-0">{`no.${card.opNum} ·`}</span>
            <span className="shrink-0 text-textSecondary">
              <b className="font-semibold text-textPrimary">{shortCount(card.replies)}</b>
              {` re · ${shortCount(card.views)} ${card.views === 1 ? 'view' : 'views'}`}
            </span>
            <LastPost card={card} className="h-[14px] leading-[14px]" />
          </span>
        </span>
      </Link>
    </li>
  )
}

export function PhoneBoard({
  place: kept,
  query,
  loading,
  failed,
  cards,
  more,
  next
}: {
  place: string
  query: string
  loading: boolean
  failed: boolean
  cards: ThreadCard[]
  more: boolean
  next: () => unknown
}) {
  const { filters } = useFilters()
  const scroller = useRef<HTMLDivElement>(null)
  const place = query ? `${kept}?${query}` : kept
  const shown = cards.filter((card) => allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`) && threadMatches(query, card))
  useLayoutEffect(() => {
    const box = scroller.current
    if (!loading && box) box.scrollTop = tops.get(place) ?? 0
  }, [place, loading, failed])
  const loadNext = () => {
    const box = scroller.current
    if (!box || loading || !more || box.scrollHeight - box.scrollTop - box.clientHeight >= MORE_PX) return
    void next()
  }
  useEffect(loadNext, [loading, more, cards.length, query])
  return (
    <div
      ref={scroller}
      id="phone-board"
      onScroll={(e) => {
        if (!loading) park(place, e.currentTarget.scrollTop)
        loadNext()
      }}
      className="h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {loading ? (
        <RowBones />
      ) : shown.length === 0 ? (
        <NoThreads id="phone-board-empty" total={failed ? null : cards.length} />
      ) : (
        <ul id="phone-board-list">
          {shown.map((card) => (
            <Row key={card.slug} card={card} />
          ))}
        </ul>
      )}
    </div>
  )
}
