import { RiArchiveLine, RiPushpinLine } from '@remixicon/react'
import { type ReactNode, useEffect, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'

import { bannersOf, seedReady, subscribeSeed } from '@/app/board/seed-images'
import { boardStore } from '@/app/board/store'
import { SECTION_SNAP, TOP_VIEW } from '@/infra/page-snap'
import type { Board, PostImage, ThreadCard } from '@/contracts/model'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const URLS = /(?:https?:\/\/|www\.)\S+/gi

export function stripUrls(text: string): string {
  return text.replace(URLS, '').replace(/[ \t]{2,}/g, ' ').trim()
}

export function greenLine(line: string): boolean {
  return line.startsWith('>') && !/^>>\d/.test(line)
}

export function tileName(slug: string): string {
  return `tile-${slug.replace(/[^a-z0-9_-]/gi, '')}`
}

export function boardMotion(): boolean {
  return typeof document.startViewTransition === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function CatalogGrid({
  id,
  cards,
  accent,
  shift
}: {
  id: string
  cards: ThreadCard[]
  accent: [number, number, number]
  shift?: boolean
}) {
  const color = `rgb(${accent.join(' ')})`
  return (
    <ul id={id} className="grid grid-cols-2 gap-x-1 gap-y-3 min-[420px]:grid-cols-3 lg:grid-cols-6">
      {cards.map((card) => (
        <li key={card.slug} className="min-w-0" style={shift ? { viewTransitionName: tileName(card.slug) } : undefined}>
          <CatalogTile card={card} color={color} shift={shift} />
        </li>
      ))}
    </ul>
  )
}

function CatalogTile({ card, color, shift }: { card: ThreadCard; color: string; shift?: boolean }) {
  const lines = stripUrls(card.excerpt)
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const w = card.thumbW ?? 4
  const h = card.thumbH ?? 3
  return (
    <Link
      to={`/board/${card.board}/${card.slug}`}
      viewTransition={shift || undefined}
      preventScrollReset
      className="group block text-left outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
    >
      <span className="flex h-[150px] w-full items-center justify-center overflow-hidden bg-backgroundTertiary">
        {card.thumb && (
          <img
            src={card.thumb}
            alt=""
            width={w}
            height={h}
            className="h-full w-full object-cover transition-[filter] duration-150 group-hover:brightness-110"
          />
        )}
      </span>
      <span className="mt-1 block font-code text-xs text-textTertiary">
        R: {card.replies} / I: {card.images}
      </span>
      <span className="mt-0.5 flex items-start gap-1 text-sm font-semibold leading-snug" style={{ color }}>
        {card.sticky && <RiPushpinLine aria-hidden size={12} className="mt-0.5 shrink-0" />}
        <span>{card.subject}</span>
      </span>
      {lines.length > 0 && (
        <span className="mt-0.5 block max-h-[4.8em] overflow-hidden text-xs leading-[1.2] text-textPrimary">
          {lines.slice(0, 6).map((line, i) => (
            <span key={i} className={cn('block', greenLine(line) && 'text-increase')}>
              {line}
            </span>
          ))}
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

export function useBoardBanner(slug: string, spin: boolean): (PostImage & { pos: string }) | null {
  const ready = useSyncExternalStore(subscribeSeed, seedReady, () => true)
  const list = bannersOf(slug, boardStore.fallbackPics())
  const key = list.map((item) => item.src).join('|')
  const src = useSyncExternalStore(
    (fn) => {
      pickListeners.add(fn)
      return () => pickListeners.delete(fn)
    },
    () => picks.get(slug) ?? '',
    () => ''
  )
  useEffect(() => {
    if (!ready) return
    const banners = bannersOf(slug, boardStore.fallbackPics())
    if (banners.length === 0) return
    const have = picks.get(slug)
    if (!spin && have && banners.some((item) => item.src === have)) return
    const next = banners[Math.floor(Math.random() * banners.length)]
    if (!next || have === next.src) return
    picks.set(slug, next.src)
    emitPick()
  }, [ready, slug, spin, key])
  return list.find((item) => item.src === src) ?? null
}

const MARK = 'h-6 w-6 shrink-0 overflow-hidden rounded-control bg-backgroundTertiary'
const NAME = 'font-code text-lg font-bold leading-none tracking-tight'

export function BoardTitle({ board, banner, subject }: { board: Board; banner: (PostImage & { pos: string }) | null; subject?: ReactNode }) {
  const color = `rgb(${board.accent.join(' ')})`
  const name = `/${board.title}/`
  return (
    <>
      <span className={MARK}>
        {banner && <img src={banner.src} alt="" className="h-full w-full object-cover" />}
      </span>
      {subject ? (
        <Link
          to={`/board/${board.slug}`}
          className={cn(NAME, 'shrink-0 rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue')}
          style={{ color }}
        >
          {name}
        </Link>
      ) : (
        <span className={cn(NAME, 'truncate')} style={{ color }}>
          {name}
        </span>
      )}
      {subject}
    </>
  )
}

export function BoardHead({
  board,
  banner,
  threads,
  posts,
  archived
}: {
  board: Board
  banner: (PostImage & { pos: string }) | null
  threads: number
  posts: number
  archived?: boolean
}) {
  const chosen = banner
  const color = `rgb(${board.accent.join(' ')})`
  return (
    <section className={cn(TOP_VIEW, 'mb-6')}>
      <div className="relative h-36 overflow-hidden rounded-card bg-backgroundTertiary">
        {chosen && (
          <img src={chosen.src} alt="" width={chosen.w} height={chosen.h} className="h-full w-full object-cover" style={{ objectPosition: chosen.pos }} />
        )}
        {!archived && (
          <Tooltip content="archive">
            <Link
              to={`/board/${board.slug}/archive`}
              aria-label="archive"
              className="absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-control border border-transparent bg-backgroundSecondary/80 text-textSecondary outline-none hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none"
            >
              <RiArchiveLine aria-hidden size={16} />
            </Link>
          </Tooltip>
        )}
      </div>
      <div className="mt-3 min-w-0">
        <h2 className="text-base font-semibold leading-tight" style={{ color }}>
          /{board.title}/
        </h2>
        <p className="mt-1 text-xs text-textTertiary">
          <span className="tabular-nums">{threads}</span> threads
          <span className="px-1.5">·</span>
          <span className="tabular-nums">{posts}</span> posts
        </p>
      </div>
    </section>
  )
}

export function boardSnapClass() {
  return cn(SECTION_SNAP, 'min-h-[calc(100dvh-var(--title-row,4rem)-var(--banner-h,0px))]')
}
