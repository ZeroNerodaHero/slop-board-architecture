import { RiArchiveLine, RiChat3Line, RiImageLine, RiPushpinLine } from '@remixicon/react'
import { memo, type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'

import { afterPictures, inSight } from '@/app/board/banner-wait'
import { type BoardCards, type DrawnCard, lineOf, setBoardQuery, useBoardQuery, useMarkWords } from '@/app/board/board-search'
import { LastPost } from '@/app/board/clock'
import { boardColor, useThreads } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useLostPicture } from '@/app/board/lost-picture'
import { greenLine, plainSnippet } from '@/app/board/post-format'
import { CARD_MARK, FoundText } from '@/app/search/Marked'
import { TOP_VIEW } from '@/infra/page-snap'
import { SEARCH_LETTERS } from '@/infra/site-search'
import type { Board, ThreadCard } from '@/contracts/model'
import { type Signs, signsIn } from '@/shared-components/about/sign-font'
import { markedPieces, signPieces } from '@/shared-components/direction-marks'
import { SearchBox } from '@/shared-components/SearchBox'
import { previewBound } from '@/shared-components/text-bound'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { counted } from '@/utils/count'

const URLS = /(?:https?:\/\/|www\.)\S+/gi

function stripUrls(text: string): string {
  return text.replace(URLS, '').replace(/[ \t]{2,}/g, ' ').trim()
}

export { greenLine }

export function opLines(text: string): string[] {
  return stripUrls(plainSnippet(text, 140))
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

export function OpText({ text, draw }: { text: string; draw?: (line: string, signs: Signs) => ReactNode }) {
  const bound = useMemo(() => previewBound(text), [text])
  const lines = opLines(bound.text).slice(0, 6)
  if (lines.length === 0) return null
  return (
    <>
      {lines.map((line, i) => (
        <span key={i} className={cn('block', greenLine(line) && 'text-increase', bound.className)}>
          {draw ? draw(line, bound.signs) : markedPieces(line, bound.signs)}
        </span>
      ))}
    </>
  )
}

export function NoThreads({ id, total, search, className }: { id: string; total: number | null; search?: BoardCards; className?: string }) {
  const searching = !!search?.words
  if (total === null || (searching && (search.waiting || search.growing || search.failure))) return null
  return (
    <p id={id} className={cn('flex items-center justify-center py-16 text-center text-sm text-textTertiary', className)}>
      {searching ? 'no threads found' : total > 0 ? 'no threads match' : 'no threads yet'}
    </p>
  )
}

export const CATALOG_GRID = 'grid grid-cols-2 gap-x-1 gap-y-3 min-[420px]:grid-cols-3 lg:grid-cols-6'

const TILE_LETTERS = 100

const BoardTile = memo(
  function BoardTile({ card, color, words, line }: DrawnCard & { color: string; words: string; line?: string | null }) {
    const further = useMemo(() => (words ? (line ?? lineOf(card, words, opLines(card.excerpt).slice(0, 4).join('\n').slice(0, TILE_LETTERS))) : null), [card, words, line])
    if (!words) return <CatalogTile card={card} color={color} />
    const draw = (text: string, signs: Signs) => <FoundText text={text} signs={signs} words={words} mark={CARD_MARK} anywhere />
    return (
      <CatalogTile
        card={card}
        color={color}
        found={{
          counted: true,
          tag: null,
          subject: draw(card.subject, signsIn(card.subject)),
          text: further ? <span className="block [overflow-wrap:anywhere]">{draw(further, signsIn(further))}</span> : <OpText text={card.excerpt} draw={draw} />
        }}
      />
    )
  },
  (was, now) => now.hidden || (was.card === now.card && was.color === now.color && was.words === now.words && was.line === now.line)
)

export function CatalogGrid({ id, list, drawn, color, total }: { id: string; list: BoardCards; drawn: DrawnCard[]; color: string; total: number | null }) {
  const wordsFor = useMarkWords(list.words, 36)
  return (
    <>
      {list.cards.length === 0 && <NoThreads id={`${id}-empty`} total={total} search={list} />}
      {drawn.length > 0 && (
        <ul id={id} className={CATALOG_GRID}>
          {drawn.map(({ card, hidden }) => (
            <li key={card.slug} hidden={hidden} className="min-w-0">
              <BoardTile card={card} hidden={hidden} color={color} words={wordsFor({ card, hidden })} line={list.lines.get(card.slug)} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

interface FoundTile {
  counted: boolean
  tag: ReactNode
  subject: ReactNode
  text: ReactNode
}

const TileTop = memo(function TileTop({ card, bare }: { card: ThreadCard; bare: boolean }) {
  return (
    <>
      <span className="relative mb-1 flex h-[150px] w-full items-center justify-center overflow-hidden bg-backgroundTertiary">
        <LeadThumb src={card.thumb} video={card.video} side={320} className="group-hover:brightness-110" />
      </span>
      <span className="flex min-h-4 items-center gap-2 font-code text-xs tabular-nums text-textTertiary">
        {!bare && (
          <>
            <Tooltip content="replies">
              <span role="img" aria-label={counted(card.replies, 'reply', 'replies')} className="inline-flex shrink-0 items-center gap-0.5">
                <RiChat3Line aria-hidden size={12} />
                {card.replies}
              </span>
            </Tooltip>
            <Tooltip content="images">
              <span role="img" aria-label={counted(card.images, 'image', 'images')} className="inline-flex shrink-0 items-center gap-0.5">
                <RiImageLine aria-hidden size={12} />
                {card.images}
              </span>
            </Tooltip>
            <LastPost card={card} className="pr-1" />
          </>
        )}
      </span>
    </>
  )
})

export function CatalogTile({ card, color, found }: { card: ThreadCard; color: string; found?: FoundTile }) {
  const lines = opLines(card.excerpt)
  return (
    <Link
      to={`/board/${card.board}/${card.slug}`}
      preventScrollReset
      className="group block scroll-mt-[var(--page-top,5rem)] rounded-card text-left outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
    >
      <TileTop card={card} bare={!!found && !found.counted} />
      {found?.tag}
      <span className="mt-0.5 flex items-start gap-1 text-sm font-semibold leading-snug" style={{ color }}>
        {card.sticky && (
          <Tooltip content="pinned">
            <span role="img" aria-label="pinned" className="mt-0.5 shrink-0">
              <RiPushpinLine aria-hidden size={12} />
            </span>
          </Tooltip>
        )}
        <span className="min-w-0 [overflow-wrap:anywhere]">{found ? found.subject : signPieces(card.subject)}</span>
      </span>
      {(found?.text || lines.length > 0) && <span className="mt-0.5 block max-h-[4.8em] overflow-hidden text-xs leading-[1.2] text-textPrimary">{found?.text ?? <OpText text={card.excerpt} />}</span>}
    </Link>
  )
}

const picks = new Map<string, string>()
const asked = new Set<string>()
const pickListeners = new Set<() => void>()

function emitPick() {
  pickListeners.forEach((fn) => fn())
}

function useBoardBanner(slug: string, pics: string[], spin: boolean, box: RefObject<HTMLElement | null>): string | null {
  const key = pics.join('|')
  const src = useSyncExternalStore(
    (fn) => {
      pickListeners.add(fn)
      return () => pickListeners.delete(fn)
    },
    () => {
      const pick = picks.get(slug) ?? ''
      return asked.has(pick) ? pick : ''
    },
    () => ''
  )
  const spun = useRef<string | null>(null)
  useEffect(() => {
    const banners = key ? key.split('|') : []
    if (banners.length === 0) return
    let pick = picks.get(slug)
    if (!((!spin || spun.current === slug) && pick && banners.includes(pick))) {
      spun.current = slug
      pick = banners[Math.floor(Math.random() * banners.length)]
      if (!pick) return
      picks.set(slug, pick)
    }
    const next = pick
    const ask = () => {
      asked.add(next)
      emitPick()
    }
    if (asked.has(next) || !box.current || inSight(box.current)) ask()
    else {
      emitPick()
      return afterPictures(box.current, ask)
    }
  }, [slug, spin, key])
  return pics.includes(src) ? src : null
}

const REACH = "max-md:after:absolute max-md:after:-inset-[9px] max-md:after:content-['']"

const REACH_TALL = "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2.5 max-md:after:content-['']"

const CORNER = cn(
  'relative flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-transparent bg-backgroundSecondary/80 text-textSecondary outline-none hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none',
  REACH
)

export const SMALL_SQUARE = cn('relative h-7 w-7 shrink-0 p-0 max-md:min-h-0', REACH)

const NAME = 'inline-flex h-6 items-center font-code text-lg font-semibold leading-[1] tracking-tight'

export function BoardTitle({ board, subject }: { board: Board; subject?: ReactNode }) {
  const color = boardColor(board.hue)
  const name = `/${board.title}/`
  return (
    <span className="inline-flex h-8 min-w-0 items-center gap-2 leading-[1]">
      {subject ? (
        <Link
          to={`/board/${board.slug}`}
          className={cn(NAME, 'relative shrink-0 rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue', REACH_TALL)}
          style={{ color }}
        >
          {name}
        </Link>
      ) : (
        <span className={cn(NAME, 'block min-w-0 truncate leading-6')} style={{ color }}>
          {name}
        </span>
      )}
      {subject ? <span className="inline-flex h-6 min-w-0 items-center leading-[1]">{subject}</span> : null}
    </span>
  )
}

export const ROW_HEIGHT = 'h-[34px] max-md:h-11'

export function BoardSearchBox({ board, id = 'board-search' }: { board: string; id?: string }) {
  const query = useBoardQuery(board)
  return <SearchBox id={id} label="search threads" value={query} onChange={(value) => setBoardQuery(board, value)} maxLength={SEARCH_LETTERS} className={ROW_HEIGHT} />
}

export function BoardHead({
  board,
  archived,
  spin = true
}: {
  board: Board
  archived?: boolean
  spin?: boolean
}) {
  const { cards } = useThreads(board.slug)
  const box = useRef<HTMLDivElement>(null)
  const chosen = useBoardBanner(
    board.slug,
    cards.flatMap((card) => (card.thumb ? [card.thumb] : [])),
    spin,
    box
  )
  const hold = useCallback((ask: () => void) => {
    if (box.current && !inSight(box.current)) return afterPictures(box.current, ask)
    ask()
    return () => undefined
  }, [])
  const picture = useLostPicture(chosen, true, hold)
  const color = boardColor(board.hue)
  const threads = archived ? board.archived : board.threads
  return (
    <section className={cn(TOP_VIEW, 'mb-6')}>
      <div ref={box} className="relative h-36 overflow-hidden rounded-card bg-backgroundTertiary">
        {chosen && (
          <img
            key={picture.asks}
            src={chosen}
            alt=""
            fetchPriority="high"
            decoding="async"
            onLoad={picture.drawn}
            onError={picture.lost}
            className="h-full w-full object-cover"
          />
        )}
        {!archived && (
          <div className="absolute bottom-2 right-2 flex max-md:bottom-3 max-md:right-3">
            <Tooltip content="archive">
              <Link to={`/board/${board.slug}/archive`} aria-label="archive" className={CORNER}>
                <RiArchiveLine aria-hidden size={16} />
              </Link>
            </Tooltip>
          </div>
        )}
      </div>
      <div className="mt-3 min-w-0">
        <h2 className="text-base font-semibold leading-tight" style={{ color }}>
          /{board.title}/
        </h2>
        <p className="mt-1 text-xs text-textTertiary">
          <span className="tabular-nums">{threads}</span> {threads === 1 ? 'thread' : 'threads'}
          {!archived && (
            <>
              <span className="px-1.5">·</span>
              <span className="tabular-nums">{board.posts}</span> {board.posts === 1 ? 'post' : 'posts'}
            </>
          )}
        </p>
      </div>
    </section>
  )
}
