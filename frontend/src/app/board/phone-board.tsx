import { RiLockLine, RiPushpinLine } from '@remixicon/react'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { fillCount, useBoneRoom } from '@/app/board/bone-fill'
import { CatalogTile, NoThreads, OpText } from '@/app/board/catalog'
import { LastPost } from '@/app/board/clock'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { NewThreadButton } from '@/app/board/new-thread-button'
import { type ListSpot, lookOf, spotAt, spotTop } from '@/app/board/phone-spot'
import { useFilters } from '@/app/board/prefs'
import { CARD, CARD_PICTURE, CARD_TEXT, CARD_TITLE, CARD_WORDS, CARDS, cardSizes, COLUMNS, ROW, ROW_SIZES, ROW_TEXT, ROW_THUMB, ROW_TITLE, ROW_WORDS, TILE, wordsAt } from '@/app/board/shapes'
import { TileBone, WordBones } from '@/app/board/tile-bone'
import { ViewMenu } from '@/app/board/view-menu'
import { type PhoneView, useViewPrefs } from '@/app/board/view-prefs'
import { PhoneSearchField, usePhoneSearch } from '@/app/search/phone-search'
import type { Board, ThreadCard } from '@/contracts/model'
import { usePhoneBack } from '@/infra/back-trail'
import { keptPlaces } from '@/infra/kept-tops'
import { cardSide } from '@/infra/thumb'
import { PhoneBar, TIGHT_BUTTON } from '@/shared-components/PhoneBar'
import { PhoneSearchButton, PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { Bone, PULSE, Skeleton } from '@/shared-components/Skeleton'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'
import { shortCount } from '@/utils/count'

const MORE_PX = 600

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

function RowBone({ i }: { i: number }) {
  return (
    <div className={ROW}>
      <Bone still className={cn(ROW_THUMB, PULSE)} />
      <span className={cn(ROW_WORDS, PULSE)}>
        <WordBones lines={['w-2/3']} className={ROW_TITLE} />
        <WordBones lines={wordsAt(i)} className={ROW_TEXT} />
        <span className="mt-auto flex h-[14px] items-center">
          <Bone still className="h-3 w-1/2" />
        </span>
      </span>
    </div>
  )
}

function CardBone({ i }: { i: number }) {
  return (
    <div className={CARD}>
      <Bone still className={cn(CARD_PICTURE, 'rounded-none', PULSE)} />
      <span className={cn(CARD_WORDS, PULSE)}>
        <WordBones lines={['w-2/3']} className={CARD_TITLE} />
        <WordBones lines={wordsAt(i)} className={CARD_TEXT} />
        <span className="mt-1 flex h-4 items-center">
          <Bone still className="h-3 w-1/2" />
        </span>
      </span>
    </div>
  )
}

function Bones({ view, threads }: { view: PhoneView; threads: number | null }) {
  const { ref, room, wide, rem } = useBoneRoom<HTMLDivElement>()
  const sizes = view === 'cards' ? cardSizes(wide) : view === 'columns' ? { ...TILE, gap: 16 } : ROW_SIZES
  const places = Array.from({ length: fillCount(room / Math.min(1, rem), sizes, threads).count }, (_, i) => i)
  return (
    <Skeleton id="board-skeleton-grid">
      <div ref={ref} className={cn(LIST[view], view === 'columns' && PULSE)}>
        {places.map((i) =>
          view === 'cards' ? (
            <CardBone key={i} i={i} />
          ) : view === 'columns' ? (
            <div key={i} className="min-w-0">
              <TileBone />
            </div>
          ) : (
            <RowBone key={i} i={i} />
          )
        )}
      </div>
    </Skeleton>
  )
}

export function PhoneBoardBones() {
  const { phone } = useViewPrefs()
  return (
    <div data-bone-room className="h-full overflow-hidden">
      <Bones view={phone} threads={null} />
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
          <span className={cn(ROW_THUMB, 'relative block overflow-hidden border border-secondaryStroke bg-backgroundTertiary')}>
            <LeadThumb src={card.thumb} video={card.video} side={160} mark="sm" />
          </span>
        )}
        <span className={ROW_WORDS}>
          <span className={cn(ROW_TITLE, '[overflow-wrap:anywhere]')}>{signPieces(card.subject || `no.${card.opNum}`)}</span>
          <span className={cn(ROW_TEXT, 'line-clamp-2 text-textSecondary [overflow-wrap:anywhere]')}>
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
  return <LeadThumb src={card.thumb} video={card.video} side={side} edge onBroken={side === 320 ? undefined : () => setSide(320)} />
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
        <span className={cn(CARD_TITLE, '[overflow-wrap:anywhere]')}>{signPieces(card.subject || `no.${card.opNum}`)}</span>
        <span className={cn(CARD_TEXT, 'text-textSecondary [overflow-wrap:anywhere]', pictured ? 'line-clamp-3' : 'line-clamp-6')}>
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
  threads,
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
  threads: number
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
      data-bone-room
      onScroll={(e) => {
        keep(e.currentTarget)
        loadNext()
      }}
      className="h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {loading ? (
        <Bones view={view} threads={threads} />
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
