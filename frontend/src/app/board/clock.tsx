import { useEffect, useState, useSyncExternalStore } from 'react'

import { lastPostAt } from '@/app/board/last-post'
import type { ThreadCard } from '@/contracts/model'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { ago, agoBrief, agoShort, postedParts } from '@/utils/since'

const TICK_MS = 30000

let tick = Date.now()
let timer: number | undefined
const listeners = new Set<() => void>()

function subscribeTick(fn: () => void) {
  listeners.add(fn)
  if (timer === undefined) {
    tick = Date.now()
    timer = window.setInterval(() => {
      tick = Date.now()
      listeners.forEach((listener) => listener())
    }, TICK_MS)
  }
  return () => {
    listeners.delete(fn)
    if (listeners.size === 0 && timer !== undefined) {
      window.clearInterval(timer)
      timer = undefined
    }
  }
}

function readTick(): number {
  return tick
}

export function useTick(): number {
  return useSyncExternalStore(subscribeTick, readTick, readTick)
}

export function useNow(stepMs = 30000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), stepMs)
    return () => window.clearInterval(id)
  }, [stepMs])
  return now
}

export function Ago({ at, className, short = false, brief = false }: { at: string | number | Date; className?: string; short?: boolean; brief?: boolean }) {
  const now = useTick()
  const iso = new Date(at).toISOString()
  return (
    <time dateTime={iso} className={className}>
      {brief ? agoBrief(iso, now) : short ? agoShort(iso, now) : ago(iso, now)}
    </time>
  )
}

export function useAgoBrief(at: number): string {
  const read = () => agoBrief(new Date(at).toISOString(), tick).trim()
  return useSyncExternalStore(subscribeTick, read, read)
}

export function LastPost({ card, className }: { card: ThreadCard; className?: string }) {
  const now = useTick()
  const at = lastPostAt(card)
  const when = new Date(at)
  const parts = postedParts(at, now)
  return (
    <Tooltip content={when.toLocaleString()}>
      <time
        dateTime={when.toISOString()}
        role="img"
        aria-label={`last post ${parts.join(' ')}`}
        className={cn('ml-auto flex h-4 min-w-0 flex-wrap justify-end gap-x-[1ch] overflow-hidden whitespace-nowrap leading-4', className)}
      >
        {parts.map((part) => (
          <span key={part} className="max-w-full truncate">
            {part}
          </span>
        ))}
      </time>
    </Tooltip>
  )
}
