import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'

import { boardColor } from '@/app/board/data'
import { bulletinSeed, newestThread, useKeptBulletin } from '@/app/home/bulletin-kept'
import { type BulletinItem, type BulletinLayout, bulletinFrame, type BulletinShow, bulletinView, classifiedThreads, composeBulletin, FRAME, liveLayout, settleHeld } from '@/app/home/bulletin-service'
import { useFeedPosts } from '@/app/home/feed-hold'
import { useHomeLists } from '@/app/home/home-lists'
import { useIsMobile } from '@/infra/mobile'

const SETTLE_MS = 1500

interface BulletinSource {
  pool: BulletinItem[]
  held: BulletinItem[] | null
  show: BulletinShow
  failure: unknown
  retry: () => void
  settle: (shown: string[], room: boolean, most: number | null) => void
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

export const BulletinThreads = createContext<BulletinSource>({ pool: [], held: null, show: 'outline', failure: null, retry: () => {}, settle: () => {} })

function useWaited(ms: number, start: boolean, round: number): boolean {
  const [fired, setFired] = useState(-1)
  useEffect(() => {
    if (!start) return
    const timer = window.setTimeout(() => setFired(round), ms)
    return () => window.clearTimeout(timer)
  }, [ms, start, round])
  return fired === round
}

export function useBulletinSource(): BulletinSource {
  const { boards, boardsFailure, retryBoards, ...threads } = useHomeLists()
  const feed = useFeedPosts()
  const pool = useMemo(
    () =>
      classifiedThreads(
        threads.lists.map(({ board, cards }) => ({ color: boardColor(board.hue), cards })),
        feed
      ),
    [threads.lists, feed]
  )
  const failed = boards ? threads.settled && !!threads.failure && threads.lists.every((list) => list.cards.length === 0) : !!boardsFailure
  const [{ held, newest }, setKept] = useKeptBulletin()
  const [round, setRound] = useState(0)
  const waited = useWaited(SETTLE_MS, !!boards && !failed && (held === null || held.length === 0), round)
  const view = bulletinView({ held, pool, listed: !!boards, settled: threads.settled, waited, failed })
  if (view.held !== held) setKept({ held: view.held, newest: newestThread(view.held ?? []) })
  const { retry: retryThreads, failure } = threads
  const retry = useCallback(() => {
    setRound((was) => was + 1)
    if (boards) retryThreads()
    else void retryBoards()
  }, [boards, retryBoards, retryThreads])
  const { lists, answered, asking } = threads
  const door = useRef<'return' | 'asking' | 'answer' | 'shut'>('return')
  useEffect(() => {
    if (asking && door.current === 'asking') door.current = 'answer'
  }, [asking])
  const settle = useCallback(
    (shown: string[], room: boolean, most: number | null) => {
      if (!held || !boards) return
      const here = new Set(pool.map((item) => item.id))
      const unknown = new Set(lists.filter((list) => !list.known).map((list) => list.board.slug))
      const returned = door.current === 'return'
      const lets = returned || (door.current === 'answer' && answered)
      if (lets) door.current = returned ? 'asking' : 'shut'
      const next = settleHeld(held, {
        shown,
        pool,
        gone: (item) => !here.has(item.id) && !unknown.has(item.board),
        since: lets && (returned || !room) ? newest : Infinity,
        most,
        grows: room
      })
      if (next !== held) setKept({ held: next, newest: lets ? Math.max(newest, newestThread(pool)) : newest })
    },
    [held, newest, pool, lists, boards, answered, setKept]
  )
  return useMemo(() => ({ pool, held: view.held, show: view.show, failure, retry, settle }), [pool, view.held, view.show, failure, retry, settle])
}

interface BulletinView {
  layout: BulletinLayout | null
  outline: BulletinLayout | null
  show: BulletinShow
  retry: () => void
}

export function useBulletinLayout(ref: RefObject<HTMLDivElement | null>): BulletinView {
  const phone = useIsMobile()
  const [seed] = useState(bulletinSeed)
  const box = useBulletinWindow(ref, phone)
  const { pool, held, show, retry, settle } = useContext(BulletinThreads)
  const frame = useMemo(
    () => (held && show === 'tiles' && box.width > 0 ? composeBulletin({ width: box.width, height: box.height, seed, phone }, held) : null),
    [held, show, box.width, box.height, seed, phone]
  )
  useLayoutEffect(() => {
    if (frame) settle(frame.placements.map((one) => one.id), frame.fit, null)
  }, [frame, settle])
  const layout = useMemo(() => (frame ? liveLayout(frame, pool) : null), [frame, pool])
  const outline = useMemo(() => (box.width > 0 ? bulletinFrame({ width: box.width, height: box.height, seed, phone }) : null), [box.width, box.height, seed, phone])
  return { layout, outline, show, retry }
}
