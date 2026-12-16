import { RiPushpinLine } from '@remixicon/react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'

import { bannersOf, seedReady, subscribeSeed } from '@/app/board/seed-images'
import type { Board, PostImage, ThreadCard } from '@/contracts/model'
import { cn } from '@/utils/cn'

const URLS = /(?:https?:\/\/|www\.)\S+/gi

export function stripUrls(text: string): string {
  return text.replace(URLS, '').replace(/[ \t]{2,}/g, ' ').trim()
}

export function greenLine(line: string): boolean {
  return line.startsWith('>') && !/^>>\d/.test(line)
}

export function CatalogGrid({ id, cards, accent }: { id: string; cards: ThreadCard[]; accent: [number, number, number] }) {
  const color = `rgb(${accent.join(' ')})`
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
  const lines = stripUrls(card.excerpt)
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const w = card.thumbW ?? 4
  const h = card.thumbH ?? 3
  return (
    <Link to={`/board/${card.board}/${card.slug}`} className="group block text-left outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue">
      {card.thumb && (
        <span className="flex w-full max-h-36 min-w-0 items-center justify-center overflow-hidden bg-backgroundTertiary" style={{ aspectRatio: `${w} / ${h}` }}>
          <img
            src={card.thumb}
            alt=""
            width={w}
            height={h}
            className="max-h-36 max-w-full object-contain transition-[filter] duration-150 group-hover:brightness-110"
          />
        </span>
      )}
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

export function BoardHead({ board, fallback }: { board: Board; fallback: PostImage[] }) {
  const ready = useSyncExternalStore(subscribeSeed, seedReady, () => true)
  const banners = bannersOf(board.slug, fallback)
  const [pick, setPick] = useState(0)
  const key = banners.map((item) => item.src).join('|')
  useEffect(() => {
    if (!ready || banners.length === 0) return
    setPick(Math.floor(Math.random() * banners.length))
  }, [ready, board.slug, key, banners.length])
  const chosen = banners.length > 0 ? banners[pick % banners.length] : null
  return (
    <div className="mb-4">
      <div className="aspect-[4/1] w-full overflow-hidden bg-backgroundTertiary">
        {chosen && <img src={chosen.src} alt="" width={chosen.w} height={chosen.h} className="h-full w-full object-cover" />}
      </div>
      <p className="mt-3 text-3xl font-semibold leading-tight" style={{ color: `rgb(${board.accent.join(' ')})` }}>
        /{board.title}/
      </p>
    </div>
  )
}
