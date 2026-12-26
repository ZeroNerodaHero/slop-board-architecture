import { type RefObject, useLayoutEffect, useState } from 'react'

import { PHONE_HEIGHT } from '@/app/home/treemap'

export const PAGE_TOP = 10
export const FEED_HEAD = 32
export const FEED_ROW = 50
export const FEED_GAP = 2
const FEED_LEAST = FEED_ROW * 2.5 + FEED_GAP * 2
const LOW = 240
const KEY = 'home:boards-map'
const KEPT = 6

export type Room = { width: number; room: number }
export type Rest = { height: number; stands: boolean }

export function mapRoom(page: number): number {
  return Math.floor(page - PAGE_TOP - FEED_HEAD - FEED_LEAST)
}

export function wholeRows(height: number, under: number): number {
  return Math.max(0, Math.floor((height - under + FEED_GAP) / (FEED_ROW + FEED_GAP)))
}

function nameOf({ width, room }: Room): string {
  return `${width}x${room}`
}

function load(): [string, number, boolean][] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((one) => Array.isArray(one) && typeof one[0] === 'string' && one[1] > 0 && one[1] < 10_000) : []
  } catch {
    return []
  }
}

export function restOf(size: Room): Rest {
  const kept = load().find(([name]) => name === nameOf(size))
  if (kept) return { height: kept[1], stands: kept[2] }
  if (size.room < LOW) return { height: PHONE_HEIGHT, stands: false }
  return { height: Math.min(PHONE_HEIGHT, size.room), stands: true }
}

export function keepRest(size: Room, { height, stands }: Rest) {
  const name = nameOf(size)
  try {
    localStorage.setItem(KEY, JSON.stringify([[name, height, stands], ...load().filter((one) => one[0] !== name)].slice(0, KEPT)))
  } catch {
    return
  }
}

export function useRoom(ruler: RefObject<HTMLElement | null>): Room | null {
  const [size, setSize] = useState<Room | null>(null)
  useLayoutEffect(() => {
    const line = ruler.current
    const tall = line?.firstElementChild
    const page = line?.closest('section')
    const shell = line?.closest('main')
    if (!line || !tall || !page || !shell) return
    const measure = () => {
      const above = page.getBoundingClientRect().top - shell.getBoundingClientRect().top
      const height = tall.getBoundingClientRect().height
      const next = { width: line.clientWidth, room: mapRoom(height ? height - above : page.clientHeight) }
      setSize((was) => (was && was.width === next.width && was.room === next.room ? was : next))
    }
    measure()
    const watch = new ResizeObserver(measure)
    for (const el of [line, tall, page]) watch.observe(el)
    return () => watch.disconnect()
  }, [ruler])
  return size
}
