import { RiStarFill, RiStarLine } from '@remixicon/react'
import { type MouseEvent, type RefObject, useEffect, useRef, useState } from 'react'

import { setFavorite, type Starred } from '@/infra/favorites'
import { cn } from '@/utils/cn'

const REMOVED_MS = 5000
const ADDED_MS = 3000

interface Change {
  on: boolean
  ms: number
}

interface TileFavoriteProps {
  tile: RefObject<HTMLElement | null>
  row: RefObject<HTMLElement | null>
  thread: Starred
  on: boolean
  finger: boolean
  onTake?: () => void
  onEnd?: () => void
}

export interface TileFavorite {
  on: boolean
  change: Change | null
  held: boolean
  remaining: () => number
  press: (e: MouseEvent<HTMLButtonElement>) => void
}

const within = (at: EventTarget | null, tile: HTMLElement | null, row: HTMLElement | null) => at instanceof Element && (!!tile?.contains(at) || !!row?.closest('[data-reach]')?.contains(at))
const keyed = (tile: HTMLElement | null, row: HTMLElement | null) => within(document.activeElement, tile, row) && !!document.activeElement?.matches(':focus-visible')

export function useTileFavorite({ tile, row, thread, on, finger, onTake, onEnd }: TileFavoriteProps): TileFavorite {
  const [change, setChange] = useState<Change | null>(null)
  const [over, setOver] = useState(false)
  const [focused, setFocused] = useState(false)
  const left = useRef(0)
  const ended = useRef(onEnd)
  useEffect(() => {
    ended.current = onEnd
  }, [onEnd])
  const held = over || focused

  useEffect(() => {
    if (!change) return
    const onOver = (e: PointerEvent) => setOver(e.pointerType !== 'touch' && within(e.target, tile.current, row.current))
    const onFocus = () => setFocused(keyed(tile.current, row.current))
    const onBlur = (e: FocusEvent) => {
      if (document.hasFocus() && !within(e.relatedTarget, tile.current, row.current)) setFocused(false)
    }
    document.addEventListener('pointerover', onOver, true)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onBlur)
    return () => {
      document.removeEventListener('pointerover', onOver, true)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onBlur)
    }
  }, [change, tile, row])

  useEffect(() => {
    if (!change || held) return
    const from = performance.now()
    const timer = setTimeout(() => {
      setChange(null)
      if (!change.on) ended.current?.()
    }, left.current)
    return () => {
      clearTimeout(timer)
      left.current = Math.max(0, left.current - (performance.now() - from))
    }
  }, [change, held])

  const live = change?.on === on ? change : null
  return {
    on,
    change: live,
    held,
    remaining: () => left.current,
    press: (e) => {
      const next = live ? null : { on: !on, ms: on ? REMOVED_MS : ADDED_MS }
      if (e.detail > 0) e.currentTarget.blur()
      left.current = next?.ms ?? 0
      setOver(e.detail > 0 && !finger)
      setFocused(keyed(tile.current, row.current))
      setChange(next)
      if (on) onTake?.()
      setFavorite(thread, !on)
    }
  }
}

export function Drain({ favorite: { change, held, remaining }, className }: { favorite: TileFavorite; className: string }) {
  const [ms] = useState(change?.ms ?? 0)
  const [delay] = useState(() => remaining() - ms)
  return (
    <span
      aria-hidden
      data-drain=""
      className={cn('pointer-events-none absolute origin-left motion-safe:animate-drain', className)}
      style={{ animationDuration: `${ms}ms`, animationDelay: `${delay}ms`, animationPlayState: held ? 'paused' : 'running' }}
    />
  )
}

const ROW =
  'relative flex w-full items-center gap-[7px] overflow-hidden whitespace-nowrap rounded-control px-2 text-xs font-medium text-textPrimary hover:bg-backgroundTertiary focus-visible:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue'

function wordsOf({ on, change }: TileFavorite): { name: string; now: string; next?: string } {
  if (change) return { name: 'undo', now: on ? 'added' : 'removed', next: 'undo' }
  return on ? { name: 'remove from favorites', now: 'in favorites', next: 'remove' } : { name: 'add to favorites', now: 'add to favorites' }
}

export function FavoriteRow({ ref, favorite, tall, keys }: { ref: RefObject<HTMLButtonElement | null>; favorite: TileFavorite; tall: boolean; keys: boolean }) {
  const { name, now, next } = wordsOf(favorite)
  const Icon = favorite.on ? RiStarFill : RiStarLine
  return (
    <button ref={ref} type="button" data-favorite-row="" aria-label={name} onClick={favorite.press} className={cn(ROW, tall ? 'h-11' : 'h-9')}>
      <Icon aria-hidden size={14} className={cn('shrink-0', favorite.on && 'text-primaryBlue')} />
      <span>{now}</span>
      <span className="ml-auto flex items-center gap-1 text-textSecondary">
        {next && <span>· {next}</span>}
        {keys && (
          <kbd aria-hidden className="border soft:rounded-[4px] bubble:rounded-[4px] border-secondaryStroke px-1 font-code text-[10px] leading-[14px]">
            ↓
          </kbd>
        )}
      </span>
      {favorite.change && <Drain favorite={favorite} className="inset-x-2.5 bottom-px h-0.5 bg-textTertiary" />}
    </button>
  )
}
