import { RiArchiveLine, RiChat3Line, RiImageLine, RiPushpinLine, RiSearchLine } from '@remixicon/react'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'

import { boardColor, useThreads } from '@/app/board/data'
import { TOP_VIEW } from '@/infra/page-snap'
import { thumbSrc } from '@/infra/thumb'
import type { Board, ThreadCard } from '@/contracts/model'
import { buttonClassName } from '@/shared-components/Button'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { counted } from '@/utils/count'

const URLS = /(?:https?:\/\/|www\.)\S+/gi

function stripUrls(text: string): string {
  return text.replace(URLS, '').replace(/[ \t]{2,}/g, ' ').trim()
}

export function greenLine(line: string): boolean {
  return line.startsWith('>') && !/^>>\d/.test(line)
}

export function opLines(text: string): string[] {
  return stripUrls(text)
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

export function OpText({ text }: { text: string }) {
  const lines = opLines(text).slice(0, 6)
  if (lines.length === 0) return null
  return (
    <>
      {lines.map((line, i) => (
        <span key={i} className={cn('block', greenLine(line) && 'text-increase')}>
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
  const q = query.trim().toLowerCase()
  if (!q) return true
  return `${card.subject}\n${card.excerpt}`.toLowerCase().includes(q)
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
      <span className="flex h-[150px] w-full items-center justify-center overflow-hidden bg-backgroundTertiary">
        {card.thumb && (
          <img src={thumbSrc(card.thumb, 320)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover group-hover:brightness-110" />
        )}
      </span>
      <span className="mt-1 flex items-center gap-2 font-code text-xs tabular-nums text-textTertiary">
        <Tooltip content="replies">
          <span role="img" aria-label={counted(card.replies, 'reply', 'replies')} className="inline-flex items-center gap-0.5">
            <RiChat3Line aria-hidden size={12} />
            {card.replies}
          </span>
        </Tooltip>
        <Tooltip content="images">
          <span role="img" aria-label={counted(card.images, 'image', 'images')} className="inline-flex items-center gap-0.5">
            <RiImageLine aria-hidden size={12} />
            {card.images}
          </span>
        </Tooltip>
      </span>
      <span className="mt-0.5 flex items-start gap-1 text-sm font-semibold leading-snug" style={{ color }}>
        {card.sticky && (
          <Tooltip content="pinned">
            <span role="img" aria-label="pinned" className="mt-0.5 shrink-0">
              <RiPushpinLine aria-hidden size={12} />
            </span>
          </Tooltip>
        )}
        <span>{card.subject}</span>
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
const pickListeners = new Set<() => void>()

function emitPick() {
  pickListeners.forEach((fn) => fn())
}

function useBoardBanner(slug: string, pics: string[], spin: boolean): string | null {
  const key = pics.join('|')
  const src = useSyncExternalStore(
    (fn) => {
      pickListeners.add(fn)
      return () => pickListeners.delete(fn)
    },
    () => picks.get(slug) ?? '',
    () => ''
  )
  const spun = useRef<string | null>(null)
  useEffect(() => {
    const banners = key ? key.split('|') : []
    if (banners.length === 0) return
    const have = picks.get(slug)
    if ((!spin || spun.current === slug) && have && banners.includes(have)) return
    spun.current = slug
    const next = banners[Math.floor(Math.random() * banners.length)]
    if (!next || have === next) return
    picks.set(slug, next)
    emitPick()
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

const NAME = 'inline-flex h-6 items-center font-code text-lg font-bold leading-[1] tracking-tight'

export function BoardTitle({ board, subject }: { board: Board; subject?: ReactNode }) {
  const color = boardColor(board.hue)
  const name = `/${board.title}/`
  return (
    <span className="inline-flex h-10 min-w-0 items-center gap-2 leading-[1]">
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

export function BoardSearch({ board, id, ghost = false }: { board: string; id: string; ghost?: boolean }) {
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
            if (e.key === 'Escape') close()
          }}
          className={cn(
            'h-7 min-w-0 rounded-control border border-transparent px-2 text-xs text-textPrimary outline-none placeholder:text-textTertiary focus-visible:border-primaryBlue max-md:text-base',
            ghost ? 'flex-1 bg-backgroundSecondary/80' : 'w-28 shrink bg-background'
          )}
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
          className={ghost ? CORNER : buttonClassName('secondary', SMALL_SQUARE, 'sm')}
        >
          <RiSearchLine aria-hidden size={ghost ? 16 : 14} />
        </button>
      </Tooltip>
    </>
  )
}

export function BoardHead({
  board,
  archived,
  spin = true,
  searchId = 'page'
}: {
  board: Board
  archived?: boolean
  spin?: boolean
  searchId?: string
}) {
  const { cards } = useThreads(board.slug)
  const chosen = useBoardBanner(
    board.slug,
    cards.flatMap((card) => (card.thumb ? [card.thumb] : [])),
    spin
  )
  const color = boardColor(board.hue)
  const threads = archived ? board.archived : board.threads
  return (
    <section className={cn(TOP_VIEW, 'mb-6')}>
      <div className="relative h-36 overflow-hidden rounded-card bg-backgroundTertiary">
<<<<<<< HEAD
        {chosen && <img src={chosen} alt="" fetchPriority="high" decoding="async" className="h-full w-full object-cover" />}
        <div className="absolute inset-x-2 bottom-2 flex items-center justify-end gap-1">
=======
        {chosen && <img src={chosen} alt="" className="h-full w-full object-cover" />}
        <div className="absolute inset-x-2 bottom-2 flex items-center justify-end gap-1 max-md:inset-x-3 max-md:bottom-3 max-md:gap-5">
>>>>>>> 7ac976bb (boards: phone tap targets reach 44px without looking bigger)
          <BoardSearch board={board.slug} id={searchId} ghost />
          {!archived && (
            <Tooltip content="archive">
              <Link to={`/board/${board.slug}/archive`} aria-label="archive" className={CORNER}>
                <RiArchiveLine aria-hidden size={16} />
              </Link>
            </Tooltip>
          )}
        </div>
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
