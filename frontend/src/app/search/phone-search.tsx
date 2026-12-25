import { atom, useAtomValue } from 'jotai'
import { type MouseEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { boardColor, useBoards } from '@/app/board/data'
import { failureOf } from '@/app/board/failure'
import { useFilters } from '@/app/board/prefs'
import { Failed } from '@/app/home/phone-lists'
import { SearchResults, YourThreads } from '@/app/search/SearchResults'
import type { Board } from '@/contracts/model'
import { onAccountLeft } from '@/infra/atoms/auth-atoms'
import { type MyThread, placeOf, useMyThreads } from '@/infra/my-threads'
import { SEARCH_LETTERS, useSiteSearch } from '@/infra/site-search'
import { store } from '@/infra/store'
import { Button } from '@/shared-components/Button'
import { UNDER_SHEETS, useSheetBack } from '@/shared-components/MobileSheet'
import { PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { SearchBox } from '@/shared-components/SearchBox'
import { Bone } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { enoughToSearch, namedBoard } from '@/utils/found-words'
import { HIDE_BARS } from '@/utils/hide-bars'

const JOIN_MS = 300
const MORE_PX = 200

interface Search {
  on: boolean
  words: string
  board: string | null
  opening: number
}

const CLOSED: Search = { on: false, words: '', board: null, opening: 0 }
const EMPTY = { found: '', top: 0, left: false, yours: null as MyThread[] | null, yoursTop: 0 }

const searchesAtom = atom<Record<string, Search>>({})
const places = new Map<string, typeof EMPTY>()

function keptAt(place: string) {
  const kept = places.get(place) ?? { ...EMPTY }
  places.set(place, kept)
  return kept
}

function put(place: string, change: Partial<Search>) {
  const all = store.get(searchesAtom)
  store.set(searchesAtom, { ...all, [place]: { ...(all[place] ?? CLOSED), ...change } })
}

function forget(place: string) {
  places.delete(place)
  const { [place]: _, ...rest } = store.get(searchesAtom)
  store.set(searchesAtom, rest)
}

onAccountLeft(() => {
  places.clear()
  store.set(searchesAtom, {})
})

const focus = (id: string) => document.getElementById(id)?.focus({ preventScroll: true })

type Chip = Pick<Board, 'slug' | 'hue'>

function useChips(page: Chip | null) {
  const { data } = useBoards()
  const { hiddenBoards = [] } = useFilters()
  const listed = data?.boards ?? (page ? [page] : [])
  return (slug: string | null): Chip | null => (slug !== null && !hiddenBoards.includes(slug) && listed.find((board) => board.slug === slug)) || null
}

function useSearch(place: string, page: Chip | null) {
  const search = useAtomValue(searchesAtom)[place] ?? CLOSED
  const chipOf = useChips(page)
  return { ...search, chip: chipOf(search.board), chipOf }
}

export function usePhoneSearch({ place, field, opener, page = null }: { place: string; field: string; opener: string; page?: Chip | null }) {
  const { on, words, chip, opening, chipOf } = useSearch(place, page)
  const type = (next: string) => {
    const named = namedBoard(next, (slug) => chipOf(slug) !== null)
    put(place, named ? { words: named.rest, board: named.slug } : { words: next })
  }
  const close = () => {
    places.delete(place)
    flushSync(() => put(place, { on: false }))
    focus(opener)
  }
  const open = () => {
    places.delete(place)
    flushSync(() => put(place, { on: true, words: '', board: page?.slug ?? null, opening: opening + 1 }))
    focus(field)
  }
  useEffect(
    () => () => {
      const last = store.get(searchesAtom)[place]
      if (last && (!last.on || (last.words === '' && !places.get(place)?.left))) forget(place)
    },
    [place]
  )
  useSheetBack(close, on, true, UNDER_SHEETS)
  return { place, field, on, words, chip, opening, type, dropChip: () => put(place, { board: null }), open, close }
}

type PhoneSearch = ReturnType<typeof usePhoneSearch>

export function PhoneSearchField({ field, words, chip, type, dropChip }: Pick<PhoneSearch, 'field' | 'words' | 'chip' | 'type' | 'dropChip'>) {
  const name = chip && `/${chip.slug}/`
  return (
    <SearchBox
      id={field}
      label={name ? `search ${name}` : 'search'}
      value={words}
      onChange={type}
      chip={chip && name ? { name, color: boardColor(chip.hue), onDrop: dropChip } : undefined}
      maxLength={SEARCH_LETTERS}
      className="h-11"
    />
  )
}

export function PhoneHomeSearch({ close, ...search }: PhoneSearch) {
  return (
    <div className="absolute left-0 right-14 top-[var(--safe-top,0px)] h-14">
      <PhoneSearchRow id="home-search-close" onClose={close}>
        <PhoneSearchField {...search} />
      </PhoneSearchRow>
    </div>
  )
}

const LIST = cn('h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)]', HIDE_BARS)

const isLink = (e: MouseEvent) => (e.target as Element).closest('a') !== null

function Found({ place, words, board }: { place: string; words: string; board: string | null }) {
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
      {failure ? <Failed id="search-failed" words={failureOf(failure) ?? 'search did not load'} retry={retry} /> : found && <SearchResults found={found} />}
      {found?.threads.more && found.board !== null && (
        <div className="flex h-14 items-center px-3">
          {broken ? (
            <Button id="search-more" size="sm" onClick={next}>
              try again
            </Button>
          ) : (
            <Bone className="h-3 w-24" />
          )}
        </div>
      )}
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

function useYours(place: string, box: RefObject<HTMLElement | null>, on: boolean): MyThread[] {
  const known = useMyThreads()
  const [rows, setRows] = useState(() => keptAt(place).yours ?? known)
  const [since] = useState(() => (keptAt(place).yours ? -JOIN_MS : performance.now()))
  const latest = useRef(known)
  const hand = useRef({ down: false, came: false })
  const take = useRef(() => {
    const fresh = !hand.current.came && performance.now() - since < JOIN_MS
    setRows((shown) => (fresh ? latest.current : joined(shown, latest.current)))
  })
  useLayoutEffect(() => {
    latest.current = known
    if (!hand.current.down) take.current()
  }, [known])
  useLayoutEffect(() => {
    if (on) keptAt(place).yours = rows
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

function Yours({ place, on }: { place: string; on: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const rows = useYours(place, box, on)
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
      <YourThreads threads={rows} />
    </div>
  )
}

function Under({ place, on, words, chip, opening }: Pick<PhoneSearch, 'place' | 'on' | 'words' | 'chip' | 'opening'>) {
  return enoughToSearch(words) ? <Found key={opening} place={place} words={words} board={chip?.slug ?? null} /> : <Yours key={opening} place={place} on={on} />
}

export function PhoneHomeFound(search: PhoneSearch) {
  return (
    <div id="home-under" data-search-comes="" inert={!search.on} className="absolute inset-0 bg-background">
      <Under {...search} />
    </div>
  )
}

export function PhoneBoardUnder({ place, page, children }: { place: string; page: Chip; children: ReactNode }) {
  const search = useSearch(place, page)
  const covered = search.on && (search.chip === null || enoughToSearch(search.words))
  return (
    <>
      <div
        inert={covered}
        onClick={(e) => {
          if (search.on && isLink(e)) keptAt(place).left = true
        }}
        className="h-full"
      >
        {children}
      </div>
      {covered && (
        <div id="board-under" className="absolute inset-0 bg-background">
          <Under place={place} {...search} />
        </div>
      )}
    </>
  )
}
