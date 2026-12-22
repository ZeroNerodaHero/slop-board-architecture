import { RiLockLine, RiPushpinLine } from '@remixicon/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { NoThreads, OpText } from '@/app/board/catalog'
import { Ago } from '@/app/board/clock'
import { NewThreadDialog } from '@/app/board/compose'
import { boardColor } from '@/app/board/data'
import { resumeWaiting } from '@/app/board/drafts'
import { LeadThumb } from '@/app/board/lead-thumb'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { allows } from '@/contracts/board-filters'
import type { Board, ThreadCard } from '@/contracts/model'
import { usePhoneBack } from '@/infra/back-trail'
import { Button } from '@/shared-components/Button'
import { PhoneBar } from '@/shared-components/PhoneBar'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { shortCount } from '@/utils/count'

const MORE_PX = 600
const BONES = 7
const KEEP = 50
const HEAD = 'border-b-[3px] px-3 pb-2 pt-3 font-code text-[11px] leading-[14px] text-textTertiary'
const ROW = 'flex min-h-[88px] w-full gap-2.5 border-b border-primaryStroke p-2.5'

const tops = new Map<string, number>()

function park(place: string, top: number) {
  tops.delete(place)
  tops.set(place, top)
  const oldest = tops.keys().next().value
  if (tops.size > KEEP && oldest !== undefined) tops.delete(oldest)
}

export function PhoneBoardBar({ board, archive }: { board: Board | null; archive: boolean }) {
  const back = usePhoneBack()
  const slug = board?.slug ?? ''
  const [composing, setComposing] = useState(false)
  const waiting = !!board && !archive && resumeWaiting(slug)
  if (waiting && !composing) setComposing(true)
  return (
    <>
      <PhoneBar back={back}>
        {!archive && (
          <Button id="board-new-thread" variant="primary" size="sm" disabled={!board} onClick={() => setComposing(true)} className="ml-auto h-11 shrink-0 px-3.5 py-0 text-[13px]">
            new thread
          </Button>
        )}
      </PhoneBar>
      {board && composing && (
        <NewThreadDialog board={slug} boardTitle={board.title} postMax={board.postMax ?? 2000} initialFile={null} onClose={() => setComposing(false)} />
      )}
    </>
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
      <div className={`${HEAD} border-primaryStroke`}>
        <Bone className="mb-1.5 mt-0.5 h-[25px] w-32" />
        <Bone className="h-[14px] w-20" />
      </div>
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
            <span>
              {`no.${card.opNum} · `}
              <Ago at={card.createdAt} short />
            </span>
            <span className="ml-auto text-textSecondary">
              <b className="font-semibold text-textPrimary">{shortCount(card.replies)}</b>
              {` re · ${shortCount(card.views)} ${card.views === 1 ? 'view' : 'views'}`}
            </span>
          </span>
        </span>
      </Link>
    </li>
  )
}

export function PhoneBoard({
  place,
  board,
  archive,
  loading,
  failed,
  cards,
  more,
  next
}: {
  place: string
  board: Board
  archive: boolean
  loading: boolean
  failed: boolean
  cards: ThreadCard[]
  more: boolean
  next: () => unknown
}) {
  const { filters } = useFilters()
  const scroller = useRef<HTMLDivElement>(null)
  const color = boardColor(board.hue)
  const count = archive ? board.archived : board.threads
  const shown = cards.filter((card) => allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`))
  useLayoutEffect(() => {
    const box = scroller.current
    const top = tops.get(place)
    if (!loading && box && top) box.scrollTop = top
  }, [place, loading])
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
      <section className={HEAD} style={{ borderColor: color, background: `color-mix(in srgb, ${color} 9%, rgb(var(--background)))` }}>
        <h1 id="board-title" className="truncate text-[26px] font-bold leading-[33px]" style={{ color }}>
          /{board.slug}/
        </h1>
        <p className="truncate tabular-nums">{`${board.title === board.slug ? '' : `${board.title} · `}${archive ? 'archive · ' : ''}${count} ${count === 1 ? 'thread' : 'threads'}`}</p>
      </section>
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
