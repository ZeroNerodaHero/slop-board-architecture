import { useLayoutEffect, useState, type RefObject } from 'react'

import { boardColor, useBoards, useEveryBoardThreads, useFeedEvents } from '@/app/board/data'
import { type BulletinLayout, classifiedThreads, composeBulletin, hashText } from '@/app/home/bulletin-service'
import { useFeedPosts } from '@/app/home/feed-live'
import { useIsMobile } from '@/infra/mobile'

function readSeed(): number {
  const raw = new URLSearchParams(window.location.search).get('seed')
  if (raw !== null && raw.trim() !== '') {
    const n = Number(raw)
    return Number.isFinite(n) ? Math.floor(Math.abs(n)) >>> 0 : hashText(raw)
  }
  return Math.floor(Math.random() * 2 ** 32) >>> 0
}

export function useSeed(): number {
  const [seed] = useState(readSeed)
  return seed
}

export function useBulletinWindow(ref: RefObject<HTMLDivElement | null>, phone: boolean): { width: number; height: number } {
  const [box, setBox] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const width = Math.round(el.clientWidth)
      let height = 0
      if (!phone) {
        const grid = el.firstElementChild instanceof HTMLElement ? el.firstElementChild : null
        const chrome = grid ? getComputedStyle(grid) : null
        const pad = chrome ? parseFloat(chrome.paddingTop) + parseFloat(chrome.paddingBottom) + parseFloat(chrome.borderTopWidth) + parseFloat(chrome.borderBottomWidth) : 0
        height = Math.max(0, Math.round(el.clientHeight - pad))
      }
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

export function useBulletinLayout(ref: RefObject<HTMLDivElement | null>): { layout: BulletinLayout | null; box: { width: number; height: number } } {
  const phone = useIsMobile()
  const seed = useSeed()
  const box = useBulletinWindow(ref, phone)
  const boards = useBoards().data?.boards
  const threads = useEveryBoardThreads((boards ?? []).map((board) => board.slug))
  const feed = useFeedPosts()
  useFeedEvents()
  const hues = new Map((boards ?? []).map((board) => [board.slug, board.hue]))
  const pool = classifiedThreads([...threads.values()].flat(), feed, (board) => boardColor(hues.get(board) ?? 0))
  const layout = box.width > 0 && boards ? composeBulletin({ width: box.width, height: box.height, seed, phone }, pool) : null
  return { layout, box }
}
