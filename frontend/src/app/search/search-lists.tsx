import { type MouseEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { failureOf } from '@/app/board/failure'
import { Failed } from '@/app/home/phone-lists'
import { keptAt, keptOwnList } from '@/app/search/search-state'
import { SearchResults, useFavoriteThreads, useRecentThreads, YourThreads } from '@/app/search/SearchResults'
import type { Favorite } from '@/infra/favorites'
import { type MyThread, placeOf } from '@/infra/my-threads'
import { useSiteSearch } from '@/infra/site-search'
import { Button } from '@/shared-components/Button'
import { Bone } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { HIDE_BARS } from '@/utils/hide-bars'

const JOIN_MS = 300
const MORE_PX = 200
const FAVORITES = 4

const LIST = cn('h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)]', HIDE_BARS)

export const isLink = (e: MouseEvent) => (e.target as Element).closest('a') !== null

export function MoreRow({ broken, next }: { broken: boolean; next: () => void }) {
  return (
    <div className="flex h-14 items-center px-3">
      {broken ? (
        <Button id="search-more" size="sm" onClick={next}>
          try again
        </Button>
      ) : (
        <Bone className="h-3 w-24" />
      )}
    </div>
  )
}

export function Found({ place, words, board }: { place: string; words: string; board: string | null }) {
  const { found, failure, retry, more, broken, next } = useSiteSearch(words, board)
  const box = useRef<HTMLDivElement>(null)
  const shown = found && `${found.board ?? ''} ${found.words}`
  useLayoutEffect(() => {
    if (!box.current || shown === undefined) return
    const kept = keptAt(place)
    box.current.scrollTop = kept.found === shown ? kept.top : 0
    kept.found = shown
  }, [place, shown])
  const loadNext = () => {
    const el = box.current
    if (el && more && !broken && el.scrollHeight - el.scrollTop - el.clientHeight < MORE_PX) next()
  }
  useEffect(loadNext, [more, broken, found])
  return (
    <div
      ref={box}
      data-search-found=""
      aria-busy={!found && !failure}
      onScroll={(e) => {
        keptAt(place).top = e.currentTarget.scrollTop
        loadNext()
      }}
      className={LIST}
    >
      {failure ? <Failed id="search-failed" words={failureOf(failure) ?? 'search did not load'} retry={retry} /> : found ? <SearchResults found={found} /> : null}
      {found?.threads.more && found.board !== null && <MoreRow broken={broken} next={next} />}
    </div>
  )
}

function joined(shown: MyThread[], known: MyThread[]): MyThread[] {
  const facts = new Map(known.map((one) => [placeOf(one), one]))
  const places = new Set(shown.map(placeOf))
  const still = shown.flatMap(({ at, ...one }) => {
    const fact = facts.get(placeOf(one))
    return fact ? { ...fact, at } : []
  })
  return [...still, ...known.filter((one) => !places.has(placeOf(one)))]
}

interface Wanted {
  board?: string
  starred?: boolean
}

interface Lists {
  yours: MyThread[]
  favorites: Favorite[]
}

function stillThere(shown: Favorite[], known: Favorite[]): Favorite[] {
  const facts = new Map(known.map((one) => [placeOf(one), one]))
  return shown.flatMap((one) => facts.get(placeOf(one)) ?? [])
}

export function useYours(place: string, box: RefObject<HTMLElement | null>, on: boolean, { board, starred = false }: Wanted = {}): Lists {
  const recent = useRecentThreads(true, board)
  const favorites = useFavoriteThreads({ on: starred }).threads
  const known = useMemo(() => ({ yours: recent, favorites: starred ? favorites.slice(0, FAVORITES) : [] }), [recent, starred, favorites])
  const [rows, setRows] = useState<Lists>(() => {
    const { yours, favorites } = keptAt(place)
    return yours ? { yours, favorites: favorites ?? [] } : known
  })
  const [since] = useState(() => (keptAt(place).yours ? -JOIN_MS : performance.now()))
  const latest = useRef(known)
  const hand = useRef({ down: false, came: false })
  const take = useRef(() => {
    const fresh = !hand.current.came && performance.now() - since < JOIN_MS
    setRows((shown) => (fresh ? latest.current : { yours: joined(shown.yours, latest.current.yours), favorites: stillThere(shown.favorites, latest.current.favorites) }))
  })
  useLayoutEffect(() => {
    latest.current = known
    if (!hand.current.down) take.current()
  }, [known])
  useLayoutEffect(() => {
    if (on) Object.assign(keptAt(place), rows)
  }, [place, on, rows])
  useEffect(() => {
    const el = box.current
    if (!el) return
    let timer = 0
    const down = () => {
      window.clearTimeout(timer)
      hand.current = { down: true, came: true }
    }
    const up = (e: Event) => {
      if (!hand.current.down || ('touches' in e && (e as TouchEvent).touches.length > 0)) return
      timer = window.setTimeout(() => {
        hand.current.down = false
        take.current()
      })
    }
    el.addEventListener('touchstart', down, { passive: true })
    el.addEventListener('mousedown', down)
    const ends = ['touchend', 'touchcancel', 'mouseup']
    for (const end of ends) window.addEventListener(end, up)
    return () => {
      window.clearTimeout(timer)
      el.removeEventListener('touchstart', down)
      el.removeEventListener('mousedown', down)
      for (const end of ends) window.removeEventListener(end, up)
    }
  }, [box])
  return rows
}

export function useOwnList(place: string, resting: boolean, { board, starred = false }: Wanted = {}): boolean {
  const recent = useRecentThreads(resting, board).length
  const favorites = useFavoriteThreads({ on: resting && starred }).threads.length
  const none = recent + (starred ? favorites : 0) === 0
  const [stays, setStays] = useState(() => keptOwnList(place))
  if (stays && !resting) setStays(false)
  useEffect(() => {
    if (!resting || !none) return
    const timer = window.setTimeout(() => setStays(true), JOIN_MS)
    return () => window.clearTimeout(timer)
  }, [resting, none])
  useEffect(() => {
    if (resting) keptAt(place).ownList = stays
  }, [place, resting, stays])
  return resting && (none || stays)
}

export function Yours({ place, on }: { place: string; on: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const rows = useYours(place, box, on, { starred: true })
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = keptAt(place).yoursTop
  }, [place])
  return (
    <div
      ref={box}
      data-search-yours=""
      onScroll={(e) => {
        if (on) keptAt(place).yoursTop = e.currentTarget.scrollTop
      }}
      onClick={(e) => {
        if (isLink(e)) keptAt(place).left = true
      }}
      className={LIST}
    >
      <YourThreads threads={rows.yours} favorites={rows.favorites} />
    </div>
  )
}
