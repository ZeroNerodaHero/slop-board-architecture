import { useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardsQuery } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useFilters } from '@/app/board/prefs'
import { boardHue } from '@/app/home/board-hue'
import { BoardPicture, usePictureRound } from '@/app/home/board-picture'
import { mostRows, RECENT_GAP, recentCols, recentRows } from '@/app/home/recent-rows'
import { useWidth } from '@/app/home/side'
import { Marked } from '@/app/search/Marked'
import { allowedThread, useRecentThreads } from '@/app/search/SearchResults'
import { textOf } from '@/app/search/ThreadCards'
import { readLocalFilters, readSeenFilters } from '@/contracts/board-filters'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { whyGone } from '@/infra/chat-video'
import { lastKept, type MyThread, placeOf } from '@/infra/my-threads'
import { signPieces } from '@/shared-components/direction-marks'
import { Bone } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const TILE =
  'relative block h-full overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary outline-none hover:border-primaryBlue focus-visible:border-primaryBlue'
const TAG =
  'absolute bottom-1 left-1 max-w-[calc(100%-0.5rem)] truncate rounded-control bg-[var(--board-fill)] px-1 font-code text-[0.625rem] font-semibold leading-4 text-[var(--board-ink)] bubble:px-1.5'

interface Recent {
  threads: MyThread[] | null
  count: number
}

function countBefore(): number {
  const words = [...readLocalFilters().words, ...(readSeenFilters()?.words ?? [])]
  return lastKept((one) => allowedThread(one, words))
}

export function useRecentTiles(): Recent | null {
  const me = useAtomValue(meAtom)
  const { ready } = useFilters()
  const boardsAsked = !useQuery({ ...boardsQuery, select: () => null }).isPending
  const threads = useRecentThreads(boardsAsked)
  const known = me !== undefined && ready
  const [held, setHeld] = useState(() => ({ me: undefined as typeof me, count: countBefore() }))
  if (known && held.me !== me) setHeld({ me, count: threads.length })
  if (held.count === 0 || (known && threads.length === 0)) return null
  return { threads: known ? threads : null, count: held.count }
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

function RecentTile({ thread, round }: { thread: MyThread; round: number }) {
  const { board, hue, subject, archived, thumb = null, video = false, no } = thread
  const name = subject || (no ? `no.${no}` : '')
  const words = (
    <span data-quote="" className="absolute inset-x-1.5 top-1 text-[0.6875rem] leading-[0.875rem] text-textSecondary">
      <Marked text={textOf({ ...thread, line: null }) || name} words="" className="line-clamp-3 [overflow-wrap:anywhere]" />
    </span>
  )
  return (
    <li className="min-w-0">
      <Tooltip content={name && signPieces(name)} className="max-w-72 whitespace-normal [overflow-wrap:anywhere]">
        <Link to={`/board/${placeOf(thread)}`} aria-label={`/${board}/ ${name}`} className={TILE} style={boardHue(hue)}>
          <span className={cn('absolute inset-0', archived && 'opacity-55')}>
            {thumb !== null ? (
              <BoardPicture srcs={[thumb]} round={round} near side={160} video={video} mark="sm" still spare={<LostPicture src={thumb}>{words}</LostPicture>} />
            ) : video ? (
              <LeadThumb src={null} video mark="sm" />
            ) : (
              words
            )}
          </span>
          <span data-tag="" className={TAG}>
            /{board}/
          </span>
        </Link>
      </Tooltip>
    </li>
  )
}

function useMostRows(box: RefObject<HTMLElement | null>): number | undefined {
  const [most, setMost] = useState<number>()
  const measure = useRef(() => {
    const part = box.current?.closest('section')
    const boards = part?.previousElementSibling
    const column = part?.parentElement
    if (!box.current || !(boards instanceof HTMLElement) || !column) return
    const tile = 4.5 * parseFloat(getComputedStyle(document.documentElement).fontSize)
    const free = column.clientHeight - boards.offsetHeight - (part.offsetHeight - box.current.offsetHeight)
    setMost(mostRows(free, tile, column.clientWidth))
  })
  useLayoutEffect(() => measure.current())
  useEffect(() => {
    const part = box.current?.closest('section')
    const watch = new ResizeObserver(() => measure.current())
    for (const el of [part?.parentElement, part?.previousElementSibling]) if (el) watch.observe(el)
    return () => watch.disconnect()
  }, [box])
  return most
}

export function RecentTiles({ threads, count }: Recent) {
  const box = useRef<HTMLDivElement>(null)
  const cols = recentCols(useWidth(box))
  const round = usePictureRound()
  const rows = recentRows(count, cols, useMostRows(box))
  const grid = { gap: RECENT_GAP, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, 4.5rem)` }
  return (
    <div ref={box}>
      {threads ? (
        <ul id="home-recent-list" aria-label="recent threads" className="grid" style={grid}>
          {threads.slice(0, rows * cols).map((thread) => (
            <RecentTile key={placeOf(thread)} thread={thread} round={round} />
          ))}
        </ul>
      ) : (
        <div id="home-recent-loading" aria-busy="true" aria-label="loading" className="grid" style={grid}>
          {Array.from({ length: Math.min(count, rows * cols) }, (_, at) => (
            <Bone key={at} className="rounded-card" />
          ))}
        </div>
      )}
    </div>
  )
}
