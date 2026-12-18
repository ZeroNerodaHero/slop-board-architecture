import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react'

import { boardColor, useBoards, useEveryBoardThreads } from '@/app/board/data'
import { type BulletinItem, type BulletinLayout, classifiedThreads, composeBulletin, FRAME, holdPool, liveLayout, phoneBulletinHeight } from '@/app/home/bulletin-service'
import { useFeedPosts } from '@/app/home/feed-hold'
import type { Board } from '@/contracts/model'
import { useIsMobile } from '@/infra/mobile'

const SETTLE_MS = 3000
const NO_BOARDS: Board[] = []

interface BulletinSource {
  boards: Board[] | undefined
  threads: ReturnType<typeof useEveryBoardThreads>
}

export function useBulletinWindow(ref: RefObject<HTMLDivElement | null>, phone: boolean): { width: number; height: number } {
  const [box, setBox] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const width = Math.round(el.clientWidth)
      const height = phone ? 0 : Math.max(0, Math.round(el.clientHeight - FRAME))
      setBox((was) => (was.width === width && was.height === height ? was : { width, height }))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    const section = el.closest('section')
    if (section) watch.observe(section)
    const column = section?.parentElement
    if (column) watch.observe(column)
    window.addEventListener('resize', measure)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [ref, phone])
  return box
}

export const BulletinThreads = createContext<BulletinSource>({ boards: undefined, threads: { lists: [], settled: false, failure: null, retry: () => {} } })

export function useBulletinSource(): BulletinSource {
  const boards = useBoards().data?.boards
  const threads = useEveryBoardThreads(boards ?? NO_BOARDS)
  return useMemo(() => ({ boards, threads }), [boards, threads])
}

function useWaited(ms: number): boolean {
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), ms)
    return () => window.clearTimeout(timer)
  }, [ms])
  return waited
}

export function useBulletinLayout(ref: RefObject<HTMLDivElement | null>): { layout: BulletinLayout | null; box: { width: number; height: number }; placeholder: number | undefined } {
  const phone = useIsMobile()
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 32) >>> 0)
  const box = useBulletinWindow(ref, phone)
  const { boards, threads } = useContext(BulletinThreads)
  const feed = useFeedPosts()
  const pool = useMemo(
    () =>
      classifiedThreads(
        threads.lists.map(({ board, cards }) => ({ color: boardColor(board.hue), cards })),
        feed
      ),
    [threads.lists, feed]
  )
  const waited = useWaited(SETTLE_MS)
  const ready = boards !== undefined && (threads.settled || (waited && pool.length > 0))
  const [held, setHeld] = useState<BulletinItem[] | null>(null)
  const next = holdPool(held, pool, ready)
  if (next !== held) setHeld(next)
  const frame = useMemo(
    () => (next && box.width > 0 ? composeBulletin({ width: box.width, height: box.height, seed, phone }, next) : null),
    [next, box.width, box.height, seed, phone]
  )
  const layout = useMemo(() => (frame ? liveLayout(frame, pool) : null), [frame, pool])
  const placeholder = phone && box.width > 0 ? phoneBulletinHeight(box.width) : undefined
  return { layout, box, placeholder }
}
