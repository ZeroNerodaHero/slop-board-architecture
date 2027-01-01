import { RiLockLine, RiPushpinLine } from '@remixicon/react'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { CatalogTile, NoThreads, OpText } from '@/app/board/catalog'
import { LastPost } from '@/app/board/clock'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { NewThreadButton } from '@/app/board/new-thread-button'
import { type ListSpot, lookOf, spotAt, spotTop } from '@/app/board/phone-spot'
import { useFilters } from '@/app/board/prefs'
import { ViewMenu } from '@/app/board/view-menu'
import { type PhoneView, useViewPrefs } from '@/app/board/view-prefs'
import { PhoneSearchField, usePhoneSearch } from '@/app/search/phone-search'
import type { Board, ThreadCard } from '@/contracts/model'
import { usePhoneBack } from '@/infra/back-trail'
import { keptPlaces } from '@/infra/kept-tops'
import { cardSide } from '@/infra/thumb'
import { PhoneBar, TIGHT_BUTTON } from '@/shared-components/PhoneBar'
import { PhoneSearchButton, PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'
import { shortCount } from '@/utils/count'

const MORE_PX = 600
const BONES = 7
const ROW = 'flex min-h-[88px] w-full gap-2.5 border-b border-primaryStroke p-2.5'
const CARDS = 'flex flex-col gap-2.5 p-2.5'
const CARD = 'block overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary'
const CARD_PICTURE = 'aspect-[3/2] w-full min-[560px]:aspect-[5/2]'
const CARD_WORDS = 'flex flex-col gap-1.5 p-3'
const COLUMNS = 'grid grid-cols-2 gap-x-2.5 gap-y-4 p-2.5'

const spots = keptPlaces<ListSpot>('board-spots')

const FIELD = 'phone-board-search'
const OPENER = 'board-search-open'

export function PhoneBoardBar({
  place,
  board,
  archive,
  shown,
  total,
  onCompose
}: {
  place: string
  board: Board | null
  archive: boolean
  shown: number
  total: number | null
  onCompose: () => void
}) {
  const back = usePhoneBack()
  const search = usePhoneSearch({ place, field: FIELD, opener: OPENER, page: board })
  return (
    <PhoneBar
      tight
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
        <NewThreadButton disabled={!board} onClick={onCompose} className={TIGHT_BUTTON} />
      )}
      <ViewMenu phone disabled={!board} archived={archive} shown={shown} total={total} />
      <PhoneSearchButton id={OPENER} disabled={!board} onClick={search.open} className={TIGHT_BUTTON} />
    </PhoneBar>
  )
}

function RowBones() {
  return Array.from({ length: BONES }, (_, i) => (
    <div key={i} className={ROW}>
      <Bone className="h-[68px] w-[68px] shrink-0 rounded-card" />
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Bone className="h-4 w-2/3" />
        <Bone className="h-4 w-full" />
        <Bone className="mt-auto h-3 w-1/2" />
      </span>
    </div>
  ))
}

function CardBones() {
  return (
    <div className={CARDS}>
      {Array.from({ length: BONES }, (_, i) => (
        <div key={i} className={CARD}>
          <Bone className={cn(CARD_PICTURE, 'rounded-none')} />
          <span className={CARD_WORDS}>
            <Bone className="h-5 w-2/3" />
            <Bone className="h-10 w-full" />
            <Bone className="mt-1 h-3.5 w-1/2" />
          </span>
        </div>
      ))}
    </div>
  )
}

function ColumnBones() {
  return (
    <div className={COLUMNS}>
      {Array.from({ length: BONES * 2 }, (_, i) => (
        <div key={i} className="min-w-0">
          <Bone className="mb-1 h-[150px] w-full rounded-none" />
          <Bone className="h-4 w-20" />
          <Bone className="mt-0.5 h-[19px] w-3/4" />
          <Bone className="mt-0.5 h-[29px] w-full" />
        </div>
      ))}
    </div>
  )
}

function Bones({ view }: { view: PhoneView }) {
  return (
    <Skeleton id="board-skeleton-grid">
      {view === 'cards' ? <CardBones /> : view === 'columns' ? <ColumnBones /> : <RowBones />}
    </Skeleton>
  )
}

export function PhoneBoardBones() {
  const { phone } = useViewPrefs()
  return (
    <div className="h-full overflow-hidden">
      <Bones view={phone} />
    </div>
  )
}

function Counts({ card, className }: { card: ThreadCard; className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5 whitespace-nowrap font-code text-[10.5px] leading-[14px] tabular-nums text-textTertiary', className)}>
      {card.sticky && <RiPushpinLine role="img" aria-label="pinned" size={11} className="shrink-0 text-caution" />}
      {card.closed && <RiLockLine role="img" aria-label="locked" size={11} className="shrink-0 text-decrease" />}
      <span className="shrink-0">{`no.${card.opNum} ·`}</span>
      <span className="shrink-0 text-textSecondary">
        <b className="font-semibold text-textPrimary">{shortCount(card.replies)}</b>
        {` re · ${shortCount(card.views)} ${card.views === 1 ? 'view' : 'views'}`}
      </span>
      <LastPost card={card} className="h-[14px] leading-[14px]" />
    </span>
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
          <Counts card={card} className="mt-auto" />
        </span>
      </Link>
    </li>
  )
}

function CardPicture({ card }: { card: ThreadCard }) {
  const [side, setSide] = useState(() => cardSide(window.devicePixelRatio))
  return <LeadThumb src={card.thumb} video={card.video} side={side} onBroken={side === 320 ? undefined : () => setSide(320)} />
}

const Card = memo(function Card({ card }: { card: ThreadCard }) {
  const pictured = !!card.thumb || !!card.video
  return (
    <Link
      to={`/board/${card.board}/${card.slug}`}
      preventScrollReset
      className={cn(CARD, 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue')}
    >
      {pictured && (
        <span className={cn('relative block overflow-hidden bg-backgroundTertiary', CARD_PICTURE)}>
          <CardPicture key={card.thumb} card={card} />
        </span>
      )}
      <span className={CARD_WORDS}>
        <span className="text-[1.0625rem] font-bold leading-[1.25] [overflow-wrap:anywhere]">{signPieces(card.subject || `no.${card.opNum}`)}</span>
        <span className={cn('text-sm leading-[1.45] text-textSecondary [overflow-wrap:anywhere]', pictured ? 'line-clamp-3' : 'line-clamp-6')}>
          <OpText text={card.opText ?? card.excerpt} />
        </span>
        <Counts card={card} className="mt-1 text-xs leading-4" />
      </span>
    </Link>
  )
})

const Tile = memo(CatalogTile)

const LIST: Record<PhoneView, string | undefined> = { rows: undefined, cards: CARDS, columns: COLUMNS }

function Thread({ card, view, color }: { card: ThreadCard; view: PhoneView; color: string }) {
  if (view === 'rows') return <Row card={card} />
  return <li className="min-w-0">{view === 'cards' ? <Card card={card} /> : <Tile card={card} color={color} locks />}</li>
}

export function PhoneBoard({
  place,
  hue,
  loading: asking,
  failed,
  cards,
  total,
  unloaded,
  more,
  next
}: {
  place: string
  hue: number
  loading: boolean
  failed: boolean
  cards: ThreadCard[]
  total: number
  unloaded: boolean
  more: boolean
  next: () => unknown
}) {
  const { phone: view, sort } = useViewPrefs()
  const { words } = useFilters().filters
  const scroller = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const gathers = unloaded && sort !== 'bump' && !failed
  const loading = asking || gathers
  const slugs = cards.map((card) => card.slug)
  const before = useRef(slugs)
  const stood = useRef(-1)
  const here = useRef<ListSpot | undefined>(undefined)
  const now = (box: HTMLElement) => ({ look: lookOf(view, box.clientWidth, words), sort, slugs })
  const spotHere = () => spots.get(place) ?? here.current
  const note = (spot: ListSpot) => {
    here.current = spot
    spots.set(place, spot)
  }
  useLayoutEffect(() => spots.stays(place, () => here.current), [place])
  const stand = () => {
    const box = scroller.current
    if (loading || !box) return
    const spot = spotHere()
    const shown = now(box)
    box.scrollTop = spot ? spotTop(spot, box, list.current, before.current, shown) : 0
    stood.current = box.scrollTop
    if (spot) note({ ...spot, top: box.scrollTop, look: shown.look, sort })
  }
  const latest = useRef(stand)
  useLayoutEffect(stand, [place, loading, failed, view, sort, words.join(' ')])
  useLayoutEffect(() => {
    before.current = slugs
    latest.current = stand
  })
  useEffect(() => {
    const box = scroller.current
    if (!box || view === 'rows') return
    let wide = box.clientWidth
    const turned = new ResizeObserver(() => {
      if (box.clientWidth === wide) return
      wide = box.clientWidth
      latest.current()
    })
    turned.observe(box)
    return () => turned.disconnect()
  }, [view])
  const keep = (box: HTMLElement) => {
    if (loading || box.scrollTop === stood.current) return
    const shown = now(box)
    const spot = spotHere()
    if (spot && spot.look !== shown.look) return stand()
    stood.current = -1
    note(spotAt(box, list.current, shown))
  }
  const loadNext = () => {
    const box = scroller.current
    if (!box || loading || !more || box.scrollHeight - box.scrollTop - box.clientHeight >= MORE_PX) return
    void next()
  }
  useEffect(loadNext, [loading, more, cards.length, view])
  useEffect(() => {
    if (gathers && more) void next()
  }, [gathers, more])
  return (
    <div
      ref={scroller}
      id="phone-board"
      onScroll={(e) => {
        keep(e.currentTarget)
        loadNext()
      }}
      className="h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {loading ? (
        <Bones view={view} />
      ) : cards.length === 0 ? (
        <NoThreads id="phone-board-empty" total={failed ? null : total} />
      ) : (
        <ul key={view} ref={list} id="phone-board-list" data-view={view} className={LIST[view]}>
          {cards.map((card) => (
            <Thread key={card.slug} card={card} view={view} color={boardColor(hue)} />
          ))}
        </ul>
      )}
    </div>
  )
}
