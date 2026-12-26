import { useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardsQuery } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useFilters } from '@/app/board/prefs'
import { boardHue } from '@/app/home/board-hue'
import { BoardPicture, usePictureRound } from '@/app/home/board-picture'
import { quoteLines, RECENT_GAP, RECENT_ROWS, recentCols, TILE_REM, tileRem } from '@/app/home/recent-rows'
import { useWidth } from '@/app/home/side'
import { Marked } from '@/app/search/Marked'
import { useRecentThreads } from '@/app/search/SearchResults'
import { textOf } from '@/app/search/ThreadCards'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { whyGone } from '@/infra/chat-video'
import { type MyThread, placeOf, useThreadsAsked } from '@/infra/my-threads'
import { signPieces } from '@/shared-components/direction-marks'
import { Bone } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const TILE =
  'relative block h-full overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary outline-none hover:border-primaryBlue focus-visible:border-primaryBlue'
const TAG =
  'absolute left-1 max-w-[calc(100%-0.5rem)] truncate rounded-control bg-[var(--board-fill)] px-1 font-code text-[0.625rem] font-semibold leading-4 text-[var(--board-ink)] bubble:px-1.5'

const QUOTE = ['', 'line-clamp-1', 'line-clamp-2', 'line-clamp-3']
const LOW_MARK = '[&_[data-play-mark]]:top-[calc((100%-1.125rem)/2)]'

function useRecentList(): MyThread[] | null {
  const me = useAtomValue(meAtom)
  const { ready } = useFilters()
  const boardsAsked = !useQuery({ ...boardsQuery, select: () => null }).isPending
  const threads = useRecentThreads(boardsAsked)
  const asked = useThreadsAsked()
  if (me === undefined || !ready || (me !== null && threads.length === 0 && !asked)) return null
  return threads
}

function LostPicture({ src, children }: { src: string; children: ReactNode }) {
  const [sensitive, setSensitive] = useState(false)
  useEffect(() => {
    let left = false
    void whyGone(src).then((why) => {
      if (!left) setSensitive(why === 'sensitive')
    })
    return () => {
      left = true
    }
  }, [src])
  if (!sensitive) return children
  return (
    <span data-sensitive="" className="absolute inset-0 flex items-center justify-center bg-neutral-900 pb-4 text-[0.6875rem] leading-none text-white">
      sensitive
    </span>
  )
}

function RecentTile({ thread, round, tile }: { thread: MyThread; round: number; tile: number }) {
  const { board, hue, subject, archived, thumb = null, video = false, no } = thread
  const low = tile < TILE_REM
  const name = subject || (no ? `no.${no}` : '')
  const words = (
    <span data-quote="" className={cn('absolute inset-x-1.5 text-[0.6875rem] leading-[0.875rem] text-textSecondary', low ? 'top-0.5' : 'top-1')}>
      <Marked text={textOf({ ...thread, line: null }) || name} words="" className={cn('[overflow-wrap:anywhere]', QUOTE[quoteLines(tile)])} />
    </span>
  )
  return (
    <li className="min-w-0">
      <Tooltip content={name && signPieces(name)} className="max-w-72 whitespace-normal [overflow-wrap:anywhere]">
        <Link to={`/board/${placeOf(thread)}`} aria-label={`/${board}/ ${name}`} className={TILE} style={boardHue(hue)}>
          <span className={cn('absolute inset-0', archived && 'opacity-55', low && LOW_MARK)}>
            {thumb !== null ? (
              <BoardPicture srcs={[thumb]} round={round} near side={160} video={video} mark="sm" still spare={<LostPicture src={thumb}>{words}</LostPicture>} />
            ) : video ? (
              <LeadThumb src={null} video mark="sm" />
            ) : (
              words
            )}
          </span>
          <span data-tag="" className={cn(TAG, low ? 'bottom-0.5' : 'bottom-1')}>
            /{board}/
          </span>
        </Link>
      </Tooltip>
    </li>
  )
}

function useTileRem(box: RefObject<HTMLElement | null>): number {
  const [tile, setTile] = useState(TILE_REM)
  const measure = useRef(() => {
    const part = box.current?.closest('section')
    const boards = part?.previousElementSibling
    const column = part?.parentElement
    const title = part?.querySelector('h2')
    if (!box.current || !title || !(boards instanceof HTMLElement) || !column) return
    const free = column.clientHeight - boards.offsetHeight - (part.offsetHeight - box.current.offsetHeight)
    setTile(tileRem(free, title.offsetHeight, parseFloat(getComputedStyle(document.documentElement).fontSize), column.clientWidth))
  })
  useLayoutEffect(() => measure.current())
  useEffect(() => {
    const part = box.current?.closest('section')
    const watch = new ResizeObserver(() => measure.current())
    for (const el of [part?.parentElement, part?.previousElementSibling]) if (el) watch.observe(el)
    return () => watch.disconnect()
  }, [box])
  return tile
}

export function RecentTiles() {
  const box = useRef<HTMLDivElement>(null)
  const threads = useRecentList()
  const cols = recentCols(useWidth(box))
  const tile = useTileRem(box)
  const round = usePictureRound()
  const places = RECENT_ROWS * cols
  const shown = threads?.slice(0, places)
  const grid = { gap: RECENT_GAP, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${RECENT_ROWS}, ${tile}rem)` }
  return (
    <div ref={box} className="relative">
      {shown ? (
        <ul id="home-recent-list" aria-label="recent threads" aria-hidden={shown.length === 0 || undefined} className="grid" style={grid}>
          {shown.map((thread) => (
            <RecentTile key={placeOf(thread)} thread={thread} round={round} tile={tile} />
          ))}
          {Array.from({ length: places - shown.length }, (_, at) => (
            <li key={`empty-${at}`} data-empty="" aria-hidden className="rounded-card border border-primaryStroke bg-backgroundSecondary/45" />
          ))}
        </ul>
      ) : (
        <div id="home-recent-loading" aria-busy="true" aria-label="loading" className="grid" style={grid}>
          {Array.from({ length: places }, (_, at) => (
            <Bone key={at} className="rounded-card" />
          ))}
        </div>
      )}
      {shown?.length === 0 && (
        <p id="home-recent-none" className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-control bg-background px-3 py-1 text-sm text-textSecondary">threads you open show here</span>
        </p>
      )}
    </div>
  )
}
