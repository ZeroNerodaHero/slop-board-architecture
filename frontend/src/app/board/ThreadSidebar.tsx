import { RiChat3Line, RiCloseLine, RiEyeLine, RiImageLine } from '@remixicon/react'
import { memo, type MouseEvent, type PointerEvent, type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'

import { type BoardCards, type DrawnCard, useDrawnCards, useMarkWords } from '@/app/board/board-search'
import { BoardHead, BoardSearchBox, CatalogGrid, NoThreads, OpText, opLines } from '@/app/board/catalog'
import { useNow } from '@/app/board/clock'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { HideWordsButton } from '@/app/board/prefs'
import { SideSearch } from '@/app/board/side-search'
import { FoundText } from '@/app/search/Marked'
import type { Board, ThreadCard } from '@/contracts/model'
import { ICON_BUTTON } from '@/shared-components/Collapsible'
import { focusOnOpen, SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { signsIn } from '@/shared-components/about/sign-font'
import { Bone } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'
import { counted, shortCount } from '@/utils/count'

type ListVariant = 'a' | 'b' | 'c' | 'd' | 'e' | 'f'
type Band = 'a' | 'e' | 'f2' | 'f3'

const EDGE_A = 240
const EDGE_E = 340
const EDGE_F = 440
const BAND_HYST = 8

function bandAt(width: number): Band {
  if (width < EDGE_A) return 'a'
  if (width < EDGE_E) return 'e'
  if (width < EDGE_F) return 'f2'
  return 'f3'
}

function bandNext(width: number, prev: Band): Band {
  const up = (band: Band): Band => {
    if (band === 'a' && width >= EDGE_A) return up('e')
    if (band === 'e' && width >= EDGE_E) return up('f2')
    if (band === 'f2' && width >= EDGE_F) return 'f3'
    return band
  }
  const down = (band: Band): Band => {
    if (band === 'f3' && width < EDGE_F - BAND_HYST) return down('f2')
    if (band === 'f2' && width < EDGE_E - BAND_HYST) return down('e')
    if (band === 'e' && width < EDGE_A - BAND_HYST) return 'a'
    return band
  }
  return down(up(prev))
}

function manualVariant(raw: string | null): ListVariant | null {
  if (raw === 'a' || raw === 'b' || raw === 'c' || raw === 'd' || raw === 'e' || raw === 'f') return raw
  return null
}

function useManualVariant(): ListVariant | null {
  const [params] = useSearchParams()
  return manualVariant(params.get('list'))
}

function layoutOf(manual: ListVariant | null, band: Band): { variant: ListVariant; cols: 2 | 3 } {
  if (manual) return { variant: manual, cols: manual === 'f' && band === 'f3' ? 3 : 2 }
  if (band === 'a') return { variant: 'a', cols: 2 }
  if (band === 'e') return { variant: 'e', cols: 2 }
  return { variant: 'f', cols: band === 'f3' ? 3 : 2 }
}

const CardStats = memo(function CardStats({ card, now }: { card: ThreadCard; now: number }) {
  const when = shortAgo(card.bumpedAt, now)
  const pill = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(0)
  const [fit, setFit] = useState({ key: '', drop: 0 })
  const key = `${width}|${card.replies}|${card.images}|${card.views}|${when}`
  const drop = fit.key === key ? fit.drop : 0
  useLayoutEffect(() => {
    const el = pill.current?.parentElement
    if (!el) return
    const ro = new ResizeObserver(() => el.clientWidth > 0 && setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = pill.current
    const shrink = () => setFit({ key, drop: drop + 1 })
    if (el && drop < 2 && el.scrollWidth > el.clientWidth) shrink()
  })
  const chip = 'pointer-events-auto inline-flex shrink-0 items-center gap-0.5 tabular-nums'
  return (
    <span
      ref={pill}
      className="pointer-events-none absolute right-1 top-1 flex max-w-[calc(100%-0.5rem)] items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-control bg-black/60 px-1.5 py-0.5 font-code text-[10px] leading-none text-white"
    >
      <Tooltip content="replies">
        <span role="img" aria-label={counted(card.replies, 'reply', 'replies')} className={chip}>
          <RiChat3Line aria-hidden size={10} />
          {shortCount(card.replies)}
        </span>
      </Tooltip>
      {drop < 1 && (
        <Tooltip content="images">
          <span role="img" aria-label={counted(card.images, 'image', 'images')} className={chip}>
            <RiImageLine aria-hidden size={10} />
            {shortCount(card.images)}
          </span>
        </Tooltip>
      )}
      <Tooltip content="views">
        <span role="img" aria-label={counted(card.views, 'view', 'views')} className={chip}>
          <RiEyeLine aria-hidden size={10} />
          {shortCount(card.views)}
        </span>
      </Tooltip>
      {drop < 2 && (
        <Tooltip content="last reply">
          <time dateTime={new Date(card.bumpedAt).toISOString()} role="img" aria-label={`last reply ${when}`} className={chip}>
            {when}
          </time>
        </Tooltip>
      )}
    </span>
  )
})

function shortAgo(at: number, now: number): string {
  const mins = Math.max(0, Math.floor((now - at) / 60000))
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function RowTitle({ text, words, className, plain }: { text: string; words: string; className: string; plain?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => el.clientWidth > 0 && setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, className])
  const node = (
    <span ref={ref} className={className}>
      {words ? <FoundText text={text} signs={signsIn(text)} words={words} anywhere /> : signPieces(text)}
    </span>
  )
  if (plain || !cut) return node
  return <Tooltip content={text}>{node}</Tooltip>
}

const ThreadRow = memo(function ThreadRow({
  board,
  card,
  active,
  variant,
  now,
  words,
  onPick
}: DrawnCard & {
  board: string
  active: boolean
  variant: ListVariant
  now: number
  words: string
  onPick?: () => void
}) {
  const [params] = useSearchParams()
  const list = params.get('list')
  const keep = list === 'a' || list === 'b' || list === 'c' || list === 'd' || list === 'e' || list === 'f' ? `?list=${list}` : ''
  const count = (
    <span className="shrink-0 text-xs tabular-nums text-textTertiary" role="img" aria-label={counted(card.replies, 'reply', 'replies')}>
      {card.replies}
    </span>
  )
  const lines = opLines(card.excerpt)
  const title = (className: string) => <RowTitle text={card.subject} words={words} className={className} plain={lines.length > 0} />
  const link = (className: string, body: ReactNode) => {
    const node = (
      <Link
        to={`/board/${board}/${card.slug}${keep}`}
        aria-current={active ? 'page' : undefined}
        onClick={onPick ? () => queueMicrotask(onPick) : undefined}
        className={className}
      >
        {body}
      </Link>
    )
    if (lines.length === 0) return node
    return (
      <Tooltip
        content={
          <span className="block max-h-[4.8em] overflow-hidden text-left text-xs font-normal leading-[1.2]">
            <OpText text={card.excerpt} />
          </span>
        }
        className="w-64 whitespace-normal px-2 py-1.5 font-normal"
      >
        {node}
      </Tooltip>
    )
  }
  if (variant === 'e') {
    return link(
      cn(
        'flex min-w-0 flex-col overflow-hidden rounded-card border outline-none focus-visible:border-primaryBlue',
        active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
      ),
      <>
        {(card.thumb || card.video) && (
          <span className="relative block aspect-[8/5] w-full overflow-hidden bg-background">
            <LeadThumb src={card.thumb} video={card.video} side={320} />
            <CardStats card={card} now={now} />
          </span>
        )}
        <span className="flex items-start px-1.5 py-1">
          {title('min-w-0 w-full line-clamp-2 text-sm font-normal leading-4 text-textPrimary')}
        </span>
      </>
    )
  }
  if (variant === 'f') {
    return link(
      cn(
        'flex min-w-0 flex-col gap-1 rounded-card border p-0.5 outline-none focus-visible:border-primaryBlue',
        active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
      ),
      <>
        {card.thumb || card.video ? (
          <span className="relative block aspect-square w-full overflow-hidden rounded-card bg-background">
            <LeadThumb src={card.thumb} video={card.video} side={320} />
            <CardStats card={card} now={now} />
          </span>
        ) : (
          <span className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-card bg-backgroundTertiary p-1 text-center text-xs leading-4 text-textSecondary">
            <span className="line-clamp-4">{words ? <FoundText text={card.subject} signs={signsIn(card.subject)} words={words} anywhere /> : signPieces(card.subject)}</span>
            <CardStats card={card} now={now} />
          </span>
        )}
        <span className="flex items-start px-0.5">
          {title('min-w-0 w-full line-clamp-2 text-xs font-normal leading-4 text-textPrimary')}
        </span>
      </>
    )
  }
  if (variant === 'b') {
    return link(
      cn(
        'flex h-6 min-w-0 items-center gap-1.5 rounded-control border px-1 outline-none focus-visible:border-primaryBlue',
        active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
      ),
      <>
        <span className="relative h-5 w-5 shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-background">
          <LeadThumb src={card.thumb} video={card.video} side={160} mark={null} />
        </span>
        {title('min-w-0 flex-1 truncate text-xs font-normal text-textPrimary')}
        {card.replies > 0 && count}
      </>
    )
  }
  if (variant === 'c') {
    return link(
      cn(
        'flex min-w-0 flex-col gap-0.5 rounded-control border-l-2 px-1.5 py-1 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue',
        active ? 'border-l-primaryBlue' : 'border-l-transparent hover:bg-backgroundTertiary'
      ),
      <>
        {title('line-clamp-2 text-sm font-normal leading-4 text-textPrimary')}
        <span className="text-xs tabular-nums text-textTertiary">{`${card.replies} · ${shortAgo(card.bumpedAt, now)}`}</span>
      </>
    )
  }
  if (variant === 'd') {
    return link(
      cn(
        'flex min-w-0 items-baseline gap-1 rounded-control px-1 py-1 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue',
        active ? 'text-primaryBlue' : 'text-textPrimary'
      ),
      <>
        <span className="shrink-0 font-code text-xs text-textTertiary">{`no.${card.opNum}`}</span>
        {title('min-w-0 flex-1 truncate text-sm font-normal')}
        <span className="shrink-0 text-xs tabular-nums text-textTertiary">{`(${card.replies})`}</span>
      </>
    )
  }
  return link(
    cn(
      'flex min-w-0 items-start gap-2 rounded-control border px-1.5 py-1 outline-none focus-visible:border-primaryBlue',
      active ? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'
    ),
    <>
      {title('min-w-0 flex-1 line-clamp-2 text-sm font-normal leading-4 text-textPrimary')}
      {count}
    </>
  )
}, (was, now) => now.hidden || (was.card === now.card && was.active === now.active && was.variant === now.variant && was.now === now.now && was.words === now.words))

function ThreadSidebarList({
  board,
  list,
  drawn,
  total,
  currentSlug,
  variant,
  cols,
  onPick
}: {
  board: string
  list: BoardCards
  drawn: DrawnCard[]
  total: number | null
  currentSlug: string
  variant: ListVariant
  cols: 2 | 3
  onPick?: () => void
}) {
  const now = useNow()
  const wordsFor = useMarkWords(list.words, 36)
  return (
    <div className="flex flex-col gap-2">
      {list.cards.length === 0 && <NoThreads id="thread-list-empty" total={total} search={list} className="py-8 text-xs" />}
      <ul
        className={cn(
          variant === 'f' && (cols === 3 ? 'grid grid-cols-3 gap-1.5' : 'grid grid-cols-2 gap-1.5'),
          variant === 'e' && 'flex flex-col gap-2',
          variant !== 'e' && variant !== 'f' && 'flex flex-col',
          (variant === 'b' || variant === 'd') && 'gap-0',
          (variant === 'a' || variant === 'c') && 'gap-0.5'
        )}
      >
        {drawn.map(({ card, hidden }) => (
          <li key={card.slug} hidden={hidden} className={variant === 'd' ? 'border-b border-primaryStroke last:border-b-0' : undefined}>
            <ThreadRow board={board} card={card} hidden={hidden} active={card.slug === currentSlug} variant={variant} now={now} words={wordsFor({ card, hidden })} onPick={onPick} />
          </li>
        ))}
      </ul>
    </div>
  )
}

const MORE_PX = 600

function nearEnd(nav: HTMLElement | null, grow: (() => void) | null) {
  if (nav && grow && nav.clientHeight > 0 && nav.scrollHeight - nav.scrollTop - nav.clientHeight < MORE_PX) grow()
}

function useSideCards(list: BoardCards, board: string, currentSlug: string, navRef: RefObject<HTMLElement | null>) {
  const { drawn, grow } = useDrawnCards(list, board, board, currentSlug)
  useLayoutEffect(() => nearEnd(navRef.current, grow), [grow])
  return { drawn, near: () => nearEnd(navRef.current, grow) }
}

export function SideBones() {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: 16 }, (_, i) => (
        <Bone key={i} className="h-[26px] w-full" />
      ))}
    </div>
  )
}

const LIST_W_KEY = 'board.threadListWidth'
const LIST_W_MIN = 200
const LIST_W_MAX = 480
const LIST_W_DEFAULT = 290

function fitListWidth(w: number): number {
  return Math.round(Math.min(LIST_W_MAX, Math.max(LIST_W_MIN, w)))
}

export function storedListWidth(): number {
  try {
    const v = Number(localStorage.getItem(LIST_W_KEY))
    if (Number.isFinite(v) && v > 0) return fitListWidth(v)
  } catch {
    return LIST_W_DEFAULT
  }
  return LIST_W_DEFAULT
}

function saveListWidth(w: number) {
  try {
    localStorage.setItem(LIST_W_KEY, String(w))
  } catch {
    return
  }
}

function useMeasuredBand(ref: { readonly current: HTMLElement | null }, initial: number) {
  const [band, setBand] = useState<Band>(() => bandAt(initial))
  const bandRef = useRef(band)
  const applyRef = useRef<(width: number, sync: boolean) => void>(() => {})
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let seen = false
    const apply = (width: number, sync: boolean) => {
      if (width < LIST_W_MIN) return
      const next = seen ? bandNext(width, bandRef.current) : bandAt(width)
      seen = true
      if (next === bandRef.current) return
      bandRef.current = next
      if (sync) flushSync(() => setBand(next))
      else setBand(next)
    }
    applyRef.current = apply
    let live = false
    apply(Math.round(el.offsetWidth), false)
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const inline = entry.borderBoxSize?.[0]?.inlineSize
      apply(Math.round(inline || el.offsetWidth), live)
    })
    ro.observe(el)
    live = true
    return () => ro.disconnect()
  }, [ref])
  const measure = useCallback(() => {
    const el = ref.current
    if (el) applyRef.current(Math.round(el.offsetWidth), false)
  }, [ref])
  return [band, measure] as const
}

function sideFloor(el: HTMLElement): number {
  const mark = el.querySelector('[data-list-start]')
  if (!(mark instanceof HTMLElement)) return 0
  const floor = Math.max(0, mark.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop)
  const body = el.querySelector('[data-side-body]')
  if (body instanceof HTMLElement && body.offsetHeight < floor + el.clientHeight) body.style.minHeight = `${Math.ceil(floor + el.clientHeight)}px`
  return floor
}

function Head({ board, count, color }: { board: string; count: number | string; color?: string }) {
  return (
    <div className="flex h-4 shrink-0 items-center gap-1 px-2 text-xs font-semibold text-textTertiary">
      <span className="min-w-0 flex-1 truncate" style={color ? { color } : undefined}>
        /{board}/ {count}
      </span>
    </div>
  )
}

export function ThreadSidebar({
  board,
  list,
  shown = [],
  total,
  currentSlug,
  catalog = false,
  loading = false
}: {
  board: Board
  list: BoardCards
  shown?: DrawnCard[]
  total: number | null
  currentSlug: string
  catalog?: boolean
  loading?: boolean
}) {
  const [width, setWidth] = useState(storedListWidth)
  const [dragging, setDragging] = useState(false)
  const asideRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const wasCatalog = useRef(catalog)
  const seenThread = useRef(false)
  const fromList = useRef(false)
  const heldLayout = useRef('')
  const prevSlug = useRef(currentSlug)
  const anchor = useRef<number | null>(null)
  const lock = useRef(false)
  const words = useRef(list.words)
  const top = useRef(0)
  const rest = useRef<{ slug: string; top: number } | null>(null)
  const { drawn, near } = useSideCards(list, board.slug, catalog ? '' : currentSlug, navRef)
  const drag = useRef<{ id: number; now: number; stop: () => void } | null>(null)
  const manual = useManualVariant()
  const [band] = useMeasuredBand(asideRef, width)
  const laid = layoutOf(manual, band)
  const color = boardColor(board.hue)
  const holdKey = `${laid.variant}-${laid.cols}-${width}`
  const held = useRef(holdKey)
  const threadHeld = useRef(currentSlug)
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav || nav.clientHeight < 1) return
    const row = nav.querySelector('[aria-current="page"]')
    if (!(row instanceof HTMLElement)) return
    const layoutChanged = held.current !== holdKey
    const sameThread = threadHeld.current === currentSlug
    if (layoutChanged && sameThread && anchor.current != null) {
      const pane = nav.getBoundingClientRect()
      const wasInView = anchor.current >= 0 && anchor.current < nav.clientHeight
      const delta = row.getBoundingClientRect().top - pane.top - anchor.current
      if (Math.abs(delta) >= 0.5) {
        lock.current = true
        nav.scrollTop += delta
        lock.current = false
      }
      const box = row.getBoundingClientRect()
      if (wasInView && (box.bottom < pane.top || box.top > pane.bottom)) {
        lock.current = true
        nav.scrollTop += box.top - pane.top - anchor.current
        lock.current = false
      }
      const floor = sideFloor(nav)
      if (nav.scrollTop < floor) {
        lock.current = true
        nav.scrollTop = floor
        lock.current = false
      }
    } else {
      anchor.current = row.getBoundingClientRect().top - nav.getBoundingClientRect().top
    }
    held.current = holdKey
    threadHeld.current = currentSlug
  }, [holdKey, currentSlug, list.cards.length])
  useLayoutEffect(() => {
    const nav = navRef.current
    const opened = !catalog && wasCatalog.current
    wasCatalog.current = catalog
    if (catalog) return
    const picked = fromList.current
    fromList.current = false
    const layoutKey = `${laid.variant}-${laid.cols}`
    const layoutChanged = heldLayout.current !== '' && heldLayout.current !== layoutKey
    heldLayout.current = layoutKey
    const slugChanged = prevSlug.current !== currentSlug
    prevSlug.current = currentSlug
    const first = !seenThread.current
    seenThread.current = true
    if (!first && !opened && !layoutChanged && !slugChanged) return
    const clip = picked && !opened && !layoutChanged && !first
    let ro: ResizeObserver | null = null
    const run = () => {
      const el = navRef.current
      if (!el || el.clientHeight < 2) return false
      const floor = sideFloor(el)
      const row = el.querySelector('[aria-current="page"]')
      if (!(row instanceof HTMLElement)) {
        if (floor > 0 && el.scrollTop < floor) el.scrollTop = floor
        return floor > 0
      }
      const paneTop = el.getBoundingClientRect().top
      const box = row.getBoundingClientRect()
      const clipped = box.top < paneTop - 1 || box.bottom > paneTop + el.clientHeight + 1
      if (clip && !clipped) return true
      const delta = box.top - paneTop - (el.clientHeight - box.height) / 2
      const top = Math.max(floor, Math.min(Math.max(floor, el.scrollHeight - el.clientHeight), el.scrollTop + delta))
      if (Math.abs(top - el.scrollTop) < 1) return true
      anchor.current = box.top - paneTop - (top - el.scrollTop)
      lock.current = true
      el.scrollTop = top
      lock.current = false
      return true
    }
    if (!run() && nav) {
      ro = new ResizeObserver(() => {
        if (run()) ro?.disconnect()
      })
      ro.observe(nav)
    }
    return () => ro?.disconnect()
  }, [catalog, currentSlug, laid.variant, laid.cols])
  useLayoutEffect(() => {
    const was = words.current
    words.current = list.words
    const nav = navRef.current
    if (catalog || !nav || nav.clientHeight < 1 || was === list.words) return
    if (!was) rest.current = { slug: currentSlug, top: top.current }
    const floor = sideFloor(nav)
    const row = nav.querySelector('[aria-current="page"]')
    const middle = row instanceof HTMLElement ? nav.scrollTop + row.getBoundingClientRect().top - nav.getBoundingClientRect().top - (nav.clientHeight - row.offsetHeight) / 2 : floor
    nav.scrollTop = list.words ? Math.min(floor, top.current) : rest.current?.slug === currentSlug ? rest.current.top : Math.max(floor, middle)
    top.current = nav.scrollTop
    if (row) anchor.current = row.getBoundingClientRect().top - nav.getBoundingClientRect().top
  }, [catalog, currentSlug, list.words])
  const onNavScroll = () => {
    top.current = navRef.current?.scrollTop ?? 0
    near()
    if (lock.current) return
    const nav = navRef.current
    const row = nav?.querySelector('[aria-current="page"]')
    if (!nav || !(row instanceof HTMLElement)) return
    anchor.current = row.getBoundingClientRect().top - nav.getBoundingClientRect().top
  }
  const finish = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    d.stop()
    document.body.style.removeProperty('user-select')
    document.body.style.removeProperty('cursor')
    setDragging(false)
    const next = fitListWidth(d.now)
    setWidth(next)
    saveListWidth(next)
  }
  useLayoutEffect(
    () => () => {
      const d = drag.current
      if (!d) return
      drag.current = null
      d.stop()
      document.body.style.removeProperty('user-select')
      document.body.style.removeProperty('cursor')
    },
    []
  )
  return (
    <div
      ref={asideRef}
      id="thread-sidebar"
      style={{ width: catalog ? '100%' : width }}
      className={cn(
        'min-h-0 min-w-0',
        catalog ? 'w-full' : 'relative h-full min-w-0 shrink-0 self-start max-lg:hidden'
      )}
    >
    <aside
      aria-label={`/${board.slug}/ threads`}
      className={cn(
        'flex min-h-0 w-full min-w-0 flex-col',
        !catalog && 'h-full overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary'
      )}
    >
      {catalog ? (
        <div className="p-1">
          <CatalogGrid id="board-catalog" list={list} drawn={shown} color={color} total={total} />
        </div>
      ) : (
      <nav
        ref={navRef}
        aria-label="threads"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a')) fromList.current = true
        }}
        onScroll={onNavScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
          <div data-side-body>
            <div className="px-2 pt-2">
              <BoardHead board={board} spin={false} />
            </div>
            <div data-list-start>
              <div className="sticky top-0 z-30 flex items-center gap-1 bg-backgroundSecondary px-2 pb-3 pt-1">
                <SideSearch
                  key={board.slug}
                  place={board.slug}
                  title={
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-textTertiary" style={{ color }}>
                      /{board.slug}/ {loading ? '' : list.cards.length}
                    </span>
                  }
                />
                <HideWordsButton id="board-side-filter" />
              </div>
              <div className="px-1 pb-1">
                {loading ? (
                  <SideBones />
                ) : (
                  <ThreadSidebarList board={board.slug} list={list} drawn={drawn} total={total} currentSlug={currentSlug} variant={laid.variant} cols={laid.cols} />
                )}
              </div>
            </div>
          </div>
      </nav>
      )}
    </aside>
    {!catalog && (
      <Tooltip content={dragging ? null : 'drag to resize'} at="right">
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="drag to resize"
          aria-valuemin={LIST_W_MIN}
          aria-valuemax={LIST_W_MAX}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0 || drag.current) return
            e.preventDefault()
            const pointerId = e.pointerId
            const originX = e.clientX
            const originW = width
            const move = (ev: globalThis.PointerEvent) => {
              const d = drag.current
              if (!d || ev.pointerId !== pointerId) return
              d.now = fitListWidth(originW + (ev.clientX - originX))
              setWidth(d.now)
            }
            const up = (ev: globalThis.PointerEvent) => {
              if (ev.pointerId !== pointerId) return
              finish()
            }
            const stop = () => {
              window.removeEventListener('pointermove', move, true)
              window.removeEventListener('pointerup', up, true)
              window.removeEventListener('pointercancel', up, true)
            }
            drag.current = { id: pointerId, now: originW, stop }
            document.body.style.userSelect = 'none'
            document.body.style.cursor = 'col-resize'
            setDragging(true)
            window.addEventListener('pointermove', move, true)
            window.addEventListener('pointerup', up, true)
            window.addEventListener('pointercancel', up, true)
            try {
              e.currentTarget.setPointerCapture(pointerId)
            } catch {
              return
            }
          }}
          onKeyDown={(e) => {
            let w: number | null = null
            if (e.key === 'ArrowRight') w = width + 16
            else if (e.key === 'ArrowLeft') w = width - 16
            else if (e.key === 'Home') w = LIST_W_MIN
            else if (e.key === 'End') w = LIST_W_MAX
            if (w === null) return
            e.preventDefault()
            const next = fitListWidth(w)
            setWidth(next)
            saveListWidth(next)
          }}
          className="group/resize absolute inset-y-0 -right-[3px] w-1.5 cursor-col-resize touch-none outline-none"
        >
          <span
            aria-hidden
            className={cn(
              'absolute inset-y-0 left-[calc(50%-0.5px)] w-px rounded-control',
              dragging
                ? 'bg-primaryBlue opacity-100'
                : 'bg-primaryStroke opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:bg-primaryBlue group-focus-visible/resize:opacity-100'
            )}
          />
        </div>
      </Tooltip>
    )}
    </div>
  )
}

export function ThreadListSheet({
  board,
  list,
  total,
  currentSlug,
  loading = false,
  onClose
}: {
  board: Board
  list: BoardCards
  total: number | null
  loading?: boolean
  currentSlug: string
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const navRef = useRef<HTMLElement | null>(null)
  const pressedBackdrop = useRef(false)
  const manual = useManualVariant()
  const { drawn, near } = useSideCards(list, board.slug, currentSlug, navRef)
  const [band, measureBand] = useMeasuredBand(dialogRef, storedListWidth())
  const laid = layoutOf(manual, band)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    measureBand()
    focusOnOpen(dialog, '#thread-list-sheet-close')
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  const centered = useRef<string | null>(null)
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav || nav.clientHeight < 2 || centered.current === currentSlug) return
    const floor = sideFloor(nav)
    const row = nav.querySelector('[aria-current="page"]')
    if (!(row instanceof HTMLElement)) {
      nav.scrollTop = floor
      if (!loading) centered.current = currentSlug
      return
    }
    centered.current = currentSlug
    const paneTop = nav.getBoundingClientRect().top
    const box = row.getBoundingClientRect()
    const delta = box.top - paneTop - (nav.clientHeight - box.height) / 2
    nav.scrollTop = Math.max(floor, Math.min(Math.max(floor, nav.scrollHeight - nav.clientHeight), nav.scrollTop + delta))
  }, [currentSlug, list.cards.length, loading])

  useSheetBack(onClose)

  const close = () => dialogRef.current?.close()
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget
  }
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) close()
  }

  return (
    <dialog
      ref={dialogRef}
      id="thread-list-sheet"
      data-sheet=""
      aria-labelledby="thread-list-sheet-title"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={onClose}
      className={cn(
        'm-auto hidden max-h-[min(560px,calc(100dvh-3rem))] w-[min(420px,calc(100vw-3rem))] flex-col overflow-hidden border border-primaryStroke bg-backgroundSecondary p-5 text-base text-textPrimary backdrop:bg-black/60 open:flex md:rounded-panel',
        SHEET_DIALOG,
        'max-md:max-h-[min(78dvh,calc(var(--vvh,100dvh)-24px))] max-md:overflow-hidden'
      )}
    >
      <SheetGrab onDismiss={close} />
      <div className="relative flex shrink-0 items-center justify-between gap-3">
        <h2 id="thread-list-sheet-title" className="sr-only">
          /{board.slug}/
        </h2>
        <Head board={board.slug} count={loading ? '' : list.cards.length} />
        <button id="thread-list-sheet-close" type="button" aria-label="close" onClick={close} className={cn(ICON_BUTTON, SHEET_CLOSE, 'shrink-0')}>
          <RiCloseLine size={14} aria-hidden />
        </button>
      </div>
      <nav ref={navRef} aria-label="threads" onScroll={near} className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div data-side-body>
          <BoardHead board={board} spin={false} />
          <div data-list-start>
            <div className="sticky top-0 z-30 flex bg-backgroundSecondary pb-2">
              <BoardSearchBox board={board.slug} id="thread-list-sheet-search" />
            </div>
            {loading ? (
              <SideBones />
            ) : (
              <ThreadSidebarList board={board.slug} list={list} drawn={drawn} total={total} currentSlug={currentSlug} variant={laid.variant} cols={laid.cols} onPick={close} />
            )}
          </div>
        </div>
      </nav>
    </dialog>
  )
}
