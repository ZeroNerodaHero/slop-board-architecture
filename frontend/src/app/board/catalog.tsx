import { RiArchiveLine, RiChat3Line, RiCloseLine, RiImageLine, RiPushpinLine, RiSearchLine } from '@remixicon/react'
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'

import { afterPictures, inSight } from '@/app/board/banner-wait'
import { LastPost } from '@/app/board/clock'
import { boardColor, useThreads } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useLostPicture } from '@/app/board/lost-picture'
import { greenLine, matchesQuery, plainSnippet } from '@/app/board/post-format'
import { TOP_VIEW } from '@/infra/page-snap'
import { shouldIgnore } from '@/infra/save-shortcut'
import type { Board, ThreadCard } from '@/contracts/model'
import { buttonClassName } from '@/shared-components/Button'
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

export function OpText({ text }: { text: string }) {
  const bound = useMemo(() => previewBound(text), [text])
  const lines = opLines(bound.text).slice(0, 6)
  if (lines.length === 0) return null
  return (
    <>
      {lines.map((line, i) => (
        <span key={i} className={cn('block', greenLine(line) && 'text-increase', bound.className)}>
          {line}
        </span>
      ))}
    </>
  )
}

const queries = new Map<string, string>()
const queryListeners = new Set<() => void>()

function emitQuery() {
  queryListeners.forEach((fn) => fn())
}

export function useBoardQuery(slug: string): string {
  return useSyncExternalStore(
    (fn) => {
      queryListeners.add(fn)
      return () => queryListeners.delete(fn)
    },
    () => queries.get(slug) ?? '',
    () => ''
  )
}

export function setBoardQuery(slug: string, value: string) {
  const prev = queries.get(slug) ?? ''
  if (prev === value) return
  if (value) queries.set(slug, value)
  else queries.delete(slug)
  emitQuery()
}

export function threadMatches(query: string, card: ThreadCard, keepSlug = ''): boolean {
  if (keepSlug && card.slug === keepSlug) return true
  return matchesQuery(query, card.subject, card.excerpt)
}

export function NoThreads({ id, total, className }: { id: string; total: number | null; className?: string }) {
  if (total === null) return null
  return (
    <p id={id} className={cn('flex items-center justify-center py-16 text-center text-sm text-textTertiary', className)}>
      {total > 0 ? 'no threads match' : 'no threads yet'}
    </p>
  )
}

export function CatalogGrid({ id, cards, color, total }: { id: string; cards: ThreadCard[]; color: string; total: number | null }) {
  if (cards.length === 0) return <NoThreads id={`${id}-empty`} total={total} />
  return (
    <ul id={id} className="grid grid-cols-2 gap-x-1 gap-y-3 min-[420px]:grid-cols-3 lg:grid-cols-6">
      {cards.map((card) => (
        <li key={card.slug} className="min-w-0">
          <CatalogTile card={card} color={color} />
        </li>
      ))}
    </ul>
  )
}

function CatalogTile({ card, color }: { card: ThreadCard; color: string }) {
  const lines = opLines(card.excerpt)
  return (
    <Link
      to={`/board/${card.board}/${card.slug}`}
      preventScrollReset
      className="group block rounded-card text-left outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
    >
      <span className="relative mb-1 flex h-[150px] w-full items-center justify-center overflow-hidden bg-backgroundTertiary">
        <LeadThumb src={card.thumb} video={card.video} side={320} className="group-hover:brightness-110" />
      </span>
      <span className="flex items-center gap-2 font-code text-xs tabular-nums text-textTertiary">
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
      </span>
      <span className="mt-0.5 flex items-start gap-1 text-sm font-semibold leading-snug" style={{ color }}>
        {card.sticky && (
          <Tooltip content="pinned">
            <span role="img" aria-label="pinned" className="mt-0.5 shrink-0">
              <RiPushpinLine aria-hidden size={12} />
            </span>
          </Tooltip>
        )}
        <span className="min-w-0 [overflow-wrap:anywhere]">{card.subject}</span>
      </span>
      {lines.length > 0 && (
        <span className="mt-0.5 block max-h-[4.8em] overflow-hidden text-xs leading-[1.2] text-textPrimary">
          <OpText text={card.excerpt} />
        </span>
      )}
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
        <span className={cn(NAME, 'min-w-0 truncate')} style={{ color }}>
          {name}
        </span>
      )}
      {subject ? <span className="inline-flex h-6 min-w-0 items-center leading-[1]">{subject}</span> : null}
    </span>
  )
}

export function BoardSearch({ board, id }: { board: string; id: string }) {
  const query = useBoardQuery(board)
  const [searching, setSearching] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (searching) field.current?.focus()
  }, [searching])
  const close = () => {
    setBoardQuery(board, '')
    setSearching(false)
  }
  return (
    <>
      {searching && (
        <input
          ref={field}
          id={`board-search-${id}`}
          value={query}
          placeholder="search"
          aria-label="search"
          autoComplete="off"
          onChange={(e) => setBoardQuery(board, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) close()
          }}
          className="h-7 w-28 min-w-0 shrink rounded-control border border-transparent bg-background px-2 text-xs text-textPrimary outline-none placeholder:text-textTertiary focus-visible:border-primaryBlue max-md:text-base"
        />
      )}
      <Tooltip content="search">
        <button
          type="button"
          aria-label="search"
          aria-expanded={searching}
          onClick={() => {
            if (searching) close()
            else setSearching(true)
          }}
          className={buttonClassName('secondary', SMALL_SQUARE, 'sm')}
        >
          <RiSearchLine aria-hidden size={14} />
        </button>
      </Tooltip>
    </>
  )
}

export const ROW_HEIGHT = 'h-[34px] max-md:h-11'

export function BoardSearchBox({ board, id = 'board-search' }: { board: string; id?: string }) {
  const query = useBoardQuery(board)
  const field = useRef<HTMLInputElement>(null)
  return (
    <div id={`${id}-box`} className={cn('relative min-w-0 flex-1', ROW_HEIGHT)}>
      <RiSearchLine aria-hidden size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-textTertiary" />
      <input
        ref={field}
        id={id}
        type="search"
        value={query}
        placeholder="search"
        aria-label="search threads"
        autoComplete="off"
        enterKeyHint="search"
        onChange={(e) => setBoardQuery(board, e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !query) return
          e.preventDefault()
          if (!shouldIgnore(e.nativeEvent)) setBoardQuery(board, '')
        }}
        className="h-full w-full min-w-0 appearance-none rounded-control border border-primaryStroke bg-backgroundSecondary pl-8 pr-8 text-sm text-textPrimary outline-none placeholder:text-textTertiary hover:border-secondaryStroke focus:border-primaryBlue max-md:pr-11 max-md:text-base [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <Tooltip content="clear">
          <button
            id={`${id}-clear`}
            type="button"
            aria-label="clear"
            onClick={() => {
              setBoardQuery(board, '')
              field.current?.focus()
            }}
            className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-control border border-transparent text-textTertiary outline-none hover:text-textPrimary focus-visible:border-primaryBlue max-md:w-11"
          >
            <RiCloseLine aria-hidden size={14} />
          </button>
        </Tooltip>
      )}
    </div>
  )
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
