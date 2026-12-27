import { useQuery } from '@tanstack/react-query'
import { atom, useAtom, useAtomValue } from 'jotai'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardsQuery } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useEarlyFilters } from '@/app/board/prefs'
import { FavoriteFailed } from '@/app/board/star-button'
import { boardHue } from '@/app/home/board-hue'
import { BoardPicture, usePictureRound } from '@/app/home/board-picture'
import { end, NONE_TAKEN, type Slot, slotsOf, take } from '@/app/home/kept-places'
import { quoteLines, RECENT_GAP, RECENT_ROWS, recentCols, TILE_REM, tileRem } from '@/app/home/recent-rows'
import { useWidth } from '@/app/home/side'
import { Drain, FavoriteRow, useTileFavorite } from '@/app/home/tile-favorite'
import { Marked } from '@/app/search/Marked'
import { textOf } from '@/app/search/found-text'
import { useFavoriteThreads, useRecentThreads } from '@/app/search/SearchResults'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { whyGone } from '@/infra/chat-video'
import { whyPictureGone } from '@/infra/kept-pictures'
import { useLastWho } from '@/infra/last-who'
import { KEPT_TEXT, type MyThread, placeOf, useThreadsAsked } from '@/infra/my-threads'
import { storedAtom } from '@/infra/stored-atom'
import { unreadLabel } from '@/infra/unread'
import { Button } from '@/shared-components/Button'
import { useLongPress } from '@/shared-components/ChatLineParts'
import { NEW_LINE, OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Bone } from '@/shared-components/Skeleton'
import { ThreadPreviewCard } from '@/shared-components/ThreadPreviewCard'
import { UnreadBadge } from '@/shared-components/UnreadBadge'
import { cn } from '@/utils/cn'
import { HIDE_BARS } from '@/utils/hide-bars'
import { roveTabs } from '@/utils/tabs'

const TILE =
  'relative block h-full overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary outline-none hover:border-primaryBlue focus-visible:border-primaryBlue group-data-[shown]/tip:border-primaryBlue [-webkit-touch-callout:none] [@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-user-drag:none]'
const TAG =
  'pointer-events-none absolute left-1 max-w-[calc(100%-0.5rem)] truncate rounded-control bg-[var(--board-fill)] px-1 font-code text-[0.625rem] font-semibold leading-4 text-[var(--board-ink)] bubble:px-1.5'

const EDGE = 'inset-x-0 top-0 h-[3px] border-b'
const QUOTE = ['', 'line-clamp-1', 'line-clamp-2', 'line-clamp-3']
const LOW_MARK = '[&_[data-play-mark]]:top-[calc((100%-1.125rem)/2)]'

function useRecentList(): MyThread[] | null {
  const me = useAtomValue(meAtom)
  const who = useLastWho()
  const shownMe = me === undefined ? who?.name : me
  const { ready } = useEarlyFilters()
  const boardsAsked = !useQuery({ ...boardsQuery, select: () => null }).isPending
  const threads = useRecentThreads(boardsAsked)
  const asked = useThreadsAsked()
  if (shownMe === undefined || !ready || (shownMe !== null && threads.length === 0 && !asked)) return null
  return threads
}

function LostPicture({ src, children }: { src: string; children: ReactNode }) {
  const [sensitive, setSensitive] = useState(() => whyPictureGone(src) === 'sensitive')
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

const TABS = ['recent', 'favorites'] as const
type Tab = (typeof TABS)[number]
const storedTabAtom = storedAtom<unknown>('home.threads', TABS[0])
const shownTabAtom = atom(
  (get): Tab => TABS.find((tab) => tab === get(storedTabAtom)) ?? TABS[0],
  (_get, set, tab: Tab) => set(storedTabAtom, tab)
)

interface TileProps {
  thread: MyThread
  round: number
  tile: number
  starred: boolean
  kept: boolean
  unread?: number
  onTake?: () => void
  onEnd?: () => void
}

function ThreadTile({ thread, round, tile, starred, kept, unread = 0, onTake, onEnd }: TileProps) {
  const { board, hue, subject, archived, thumb = null, video = false, no } = thread
  const low = tile < TILE_REM
  const tileRef = useRef<HTMLLIElement>(null)
  const row = useRef<HTMLButtonElement>(null)
  const { open: pressed, close, ref: link, handlers } = useLongPress<HTMLAnchorElement>()
  const [keys, setKeys] = useState(false)
  const favorite = useTileFavorite({ tile: tileRef, row, thread, on: starred, finger: pressed, onTake, onEnd })
  const gone = favorite.change?.on === false
  const name = subject || (no ? `no.${no}` : '')
  const words = (
    <span data-quote="" className={cn('pointer-events-none absolute inset-x-1.5 text-[0.6875rem] leading-[0.875rem] text-textSecondary', low ? 'top-0.5' : 'top-1')}>
      <Marked text={textOf({ ...thread, line: null }) || name} words="" className={cn('[overflow-wrap:anywhere]', QUOTE[quoteLines(tile)])} />
    </span>
  )
  return (
    <li ref={tileRef} className="relative min-w-0 snap-start">
      <ThreadPreviewCard
        thread={thread}
        no={no ?? null}
        hue={hue}
        replies={thread.replies}
        title={subject}
        text={thread.text ?? ''}
        most={KEPT_TEXT}
        pictures={thumb === null ? [] : [{ src: thumb, video }]}
        place="below"
        action={<FavoriteRow ref={row} favorite={favorite} tall={pressed} keys={keys && !favorite.change} />}
        dim={gone}
        open={pressed}
        onHide={close}
      >
        <Link
          ref={link}
          {...handlers}
          to={`/board/${placeOf(thread)}`}
          tabIndex={0}
          onFocus={(e) => setKeys(e.currentTarget.matches(':focus-visible'))}
          onPointerEnter={() => setKeys(false)}
          aria-label={`/${board}/ ${name}${unread > 0 ? `, ${unreadLabel(unread)}` : ''}`}
          className={TILE}
          style={boardHue(hue)}
        >
          <span className={cn('absolute inset-0 motion-safe:transition-opacity motion-safe:duration-150', archived && 'opacity-55', gone && 'opacity-30', low && LOW_MARK)}>
            {thumb !== null ? (
              <BoardPicture srcs={[thumb]} round={round} near side={160} video={video} mark="sm" still spare={<LostPicture src={thumb}>{words}</LostPicture>} />
            ) : video ? (
              <LeadThumb src={null} video mark="sm" />
            ) : (
              words
            )}
          </span>
          <span data-tag="" className={cn(TAG, low ? 'bottom-0.5' : 'bottom-1', unread > 0 && 'max-w-[calc(100%-2.5rem)]')}>
            /{board}/
          </span>
          <UnreadBadge count={unread} className={cn('right-1 top-auto', low ? 'bottom-0.5' : 'bottom-1')} />
          {!kept && (
            <span
              aria-hidden
              data-edge={starred ? 'on' : 'off'}
              className={cn('pointer-events-none absolute origin-left border-black/55 bg-primaryBlue motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out', EDGE, !starred && 'scale-x-0')}
            />
          )}
          {gone && <Drain favorite={favorite} className={cn('border-black/60 bg-textPrimary', EDGE)} />}
        </Link>
      </ThreadPreviewCard>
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

export function ThreadTabs() {
  const [now, pick] = useAtom(shownTabAtom)
  return (
    <span role="tablist" aria-label="threads" onKeyDown={roveTabs} className="flex w-full items-center justify-between">
      {TABS.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={`home-${tab}-title`}
          aria-selected={now === tab}
          aria-controls="home-threads"
          tabIndex={now === tab ? 0 : -1}
          onClick={() => pick(tab)}
          className={cn(
            SECTION_TITLE,
            'rounded-control text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue',
            now === tab ? NEW_LINE : cn(OFFLINE_LINE, 'text-textTertiary hover:text-textPrimary')
          )}
        >
          {tab}
        </button>
      ))}
    </span>
  )
}

const EMPTY_TILE = { 'data-empty': '', 'aria-hidden': true, className: 'snap-start rounded-card border border-primaryStroke bg-backgroundSecondary/45' } as const
const EMPTY: Record<Tab, string> = { recent: 'threads you open show here', favorites: 'star a thread to keep it here' }

export function ThreadTiles() {
  const tab = useAtomValue(shownTabAtom)
  const box = useRef<HTMLDivElement>(null)
  const recent = useRecentList()
  const favorites = useFavoriteThreads({ fresh: true, last: true })
  const kept = tab === 'favorites'
  const threads: (MyThread & { unread?: number })[] | null = kept ? (favorites.known ? favorites.threads : null) : recent
  const me = useAtomValue(meAtom)
  const view = `${me} ${tab}`
  const [held, setHeld] = useState({ view, taken: NONE_TAKEN })
  if (held.view !== view) setHeld({ view, taken: NONE_TAKEN })
  const slots: Slot<MyThread & { unread?: number }>[] | undefined = kept && threads ? slotsOf(favorites.threads, held.taken) : threads?.map((thread) => ({ place: placeOf(thread), thread }))
  const none = slots?.every(({ thread }) => thread === null)
  const cols = recentCols(useWidth(box))
  const tile = useTileRem(box)
  const round = usePictureRound()
  const rows = kept && slots ? Math.max(RECENT_ROWS, Math.ceil(slots.length / cols)) : RECENT_ROWS
  const places = rows * cols
  const shown = slots?.slice(0, places)
  const grid = { gap: RECENT_GAP, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: `${tile}rem` }
  const height = `calc(${RECENT_ROWS * tile}rem + ${(RECENT_ROWS - 1) * RECENT_GAP}px)`
  const failed = kept && favorites.failed
  return (
    <div ref={box} id="home-threads" role="tabpanel" aria-labelledby={`home-${tab}-title`} className="relative">
      <div key={tab} data-tip-clip="" className={cn('overflow-x-hidden', rows > RECENT_ROWS ? cn('snap-y snap-mandatory overflow-y-auto', HIDE_BARS) : 'overflow-y-hidden')} style={{ height }}>
        {shown ? (
          <ul id={`home-${tab}-list`} aria-label={`${tab} threads`} aria-hidden={none || undefined} className="grid" style={grid}>
            {shown.map(({ place, thread }) => thread === null ? (
              <li key={place} {...EMPTY_TILE} />
            ) : (
              <ThreadTile
                key={place}
                thread={thread}
                round={round}
                tile={tile}
                starred={favorites.has(place)}
                kept={kept}
                unread={kept ? thread.unread : 0}
                onTake={kept ? () => setHeld((was) => ({ view, taken: take(was.taken, slotsOf(favorites.threads, was.taken), place) })) : undefined}
                onEnd={kept ? () => setHeld((was) => (was.view === view ? { view, taken: end(was.taken, place) } : was)) : undefined}
              />
            ))}
            {Array.from({ length: places - shown.length }, (_, at) => (
              <li key={`empty-${at}`} {...EMPTY_TILE} />
            ))}
          </ul>
        ) : failed ? (
          <div className="grid" style={grid}>
            {Array.from({ length: places }, (_, at) => (
              <span key={at} aria-hidden className="rounded-card border border-primaryStroke bg-backgroundSecondary/45" />
            ))}
          </div>
        ) : (
          <div id={`home-${tab}-loading`} aria-busy="true" aria-label="loading" className="grid" style={grid}>
            {Array.from({ length: places }, (_, at) => (
              <Bone key={at} className="rounded-card" />
            ))}
          </div>
        )}
      </div>
      {none && (
        <p id={`home-${tab}-none`} className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-control bg-background px-3 py-1 text-sm text-textSecondary">{EMPTY[tab]}</span>
        </p>
      )}
      {failed && (
        <div id="home-favorites-failed" aria-live="polite" className="absolute inset-0 flex items-center justify-center">
          <p className="flex items-center gap-3 rounded-control bg-background px-3 py-1 text-sm text-textSecondary">
            favorites did not load
            <Button size="sm" onClick={favorites.retry}>
              try again
            </Button>
          </p>
        </div>
      )}
      <FavoriteFailed />
    </div>
  )
}
