import { RiLockLine, RiPushpinLine } from '@remixicon/react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

import { NoThreads, OpText } from '@/app/board/catalog'
import { LastPost } from '@/app/board/clock'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { NewThreadButton } from '@/app/board/new-thread-button'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { PhoneSearchField, usePhoneSearch } from '@/app/search/phone-search'
import { allows } from '@/contracts/board-filters'
import type { Board, ThreadCard } from '@/contracts/model'
import { usePhoneBack } from '@/infra/back-trail'
import { readKept, writeKept } from '@/infra/session-kept'
import { BAR_BUTTON, PhoneBar } from '@/shared-components/PhoneBar'
import { PhoneSearchButton, PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { signPieces } from '@/shared-components/direction-marks'
import { shortCount } from '@/utils/count'

const MORE_PX = 600
const BONES = 7
const KEEP = 50
const ROW = 'flex min-h-[88px] w-full gap-2.5 border-b border-primaryStroke p-2.5'

const TOPS = 'board-tops'
const tops = new Map(readKept<[string, number]>(TOPS).list)
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => writeKept(TOPS, [...tops]))

function park(place: string, top: number) {
  tops.delete(place)
  tops.set(place, top)
  const oldest = tops.keys().next().value
  if (tops.size > KEEP && oldest !== undefined) tops.delete(oldest)
}

const FIELD = 'phone-board-search'
const OPENER = 'board-search-open'

export function PhoneBoardBar({ place, board, archive, onCompose }: { place: string; board: Board | null; archive: boolean; onCompose: () => void }) {
  const back = usePhoneBack()
  const search = usePhoneSearch({ place, field: FIELD, opener: OPENER, page: board })
  return (
    <PhoneBar
      back={back}
      name={board && `/${board.slug}/`}
      color={board ? boardColor(board.hue) : undefined}
      titleId="board-title"
      tag={archive ? 'archive' : undefined}
      search={
        board && search.on ? (
          <PhoneSearchRow id="board-search-close" onClose={search.close}>
            <h1 id="board-title" className="sr-only">{`/${board.slug}/`}</h1>
            <PhoneSearchField {...search} />
          </PhoneSearchRow>
        ) : undefined
      }
    >
      {!archive && (
        <NewThreadButton disabled={!board} onClick={onCompose} className={BAR_BUTTON} />
      )}
      <PhoneSearchButton id={OPENER} disabled={!board} onClick={search.open} />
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
          <span className="text-[15px] font-bold leading-[1.2] [overflow-wrap:anywhere]">{signPieces(card.subject || `no.${card.opNum}`)}</span>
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
  place,
  loading,
  failed,
  cards,
  more,
  next
}: {
  place: string
  loading: boolean
  failed: boolean
  cards: ThreadCard[]
  more: boolean
  next: () => unknown
}) {
  const { filters } = useFilters()
  const scroller = useRef<HTMLDivElement>(null)
  const shown = cards.filter((card) => allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`))
  useLayoutEffect(() => {
    const box = scroller.current
    if (!loading && box) box.scrollTop = tops.get(place) ?? 0
  }, [place, loading, failed])
  const loadNext = () => {
    const box = scroller.current
    if (!box || loading || !more || box.scrollHeight - box.scrollTop - box.clientHeight >= MORE_PX) return
    void next()
  }
  useEffect(loadNext, [loading, more, cards.length])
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
