import { useEffect, useState, useSyncExternalStore } from 'react'

import { ago, agoShort } from '@/utils/since'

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

export function useNow(stepMs = 30000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), stepMs)
    return () => window.clearInterval(id)
  }, [stepMs])
  return now
}

export function Ago({ at, className, short = false }: { at: string | number | Date; className?: string; short?: boolean }) {
  const now = useSyncExternalStore(subscribeTick, readTick, readTick)
  const iso = new Date(at).toISOString()
  return (
    <time dateTime={iso} className={className}>
      {short ? agoShort(iso, now) : ago(iso, now)}
    </time>
  )
}
