import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { failureOf } from '@/app/board/failure'
import { Failed } from '@/app/home/phone-lists'
import { SearchResults, YourThreads } from '@/app/search/SearchResults'
import { onAccountLeft } from '@/infra/atoms/auth-atoms'
import { type MyThread, placeOf, useMyThreads } from '@/infra/my-threads'
import { SEARCH_LETTERS, useSiteSearch } from '@/infra/site-search'
import { UNDER_SHEETS, useSheetBack } from '@/shared-components/MobileSheet'
import { PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { SearchBox } from '@/shared-components/SearchBox'
import { cn } from '@/utils/cn'
import { enoughToSearch } from '@/utils/found-words'
import { HIDE_BARS } from '@/utils/hide-bars'

export const HOME_SEARCH_OPENER = 'home-search-open'
const FIELD = 'home-search'
const JOIN_MS = 300

const EMPTY = { words: '', found: '', top: 0, left: false, yours: null as MyThread[] | null, yoursTop: 0 }
const kept = { ...EMPTY }

onAccountLeft(() => Object.assign(kept, EMPTY))

const focus = (id: string) => document.getElementById(id)?.focus({ preventScroll: true })

export function useHomeSearch() {
  const [words, setWords] = useState(kept.words)
  const [asked, setAsked] = useState(kept.left)
  const [last, setLast] = useState('')
  const [opening, setOpening] = useState(0)
  const on = asked || words !== ''
  const type = (next: string) => {
    kept.words = next
    setWords(next)
    setAsked(true)
  }
  const empty = () => {
    setLast('')
    setWords('')
    setAsked(false)
  }
  const close = () => {
    Object.assign(kept, EMPTY)
    flushSync(() => {
      empty()
      setLast(words)
    })
    focus(HOME_SEARCH_OPENER)
  }
  const open = () => {
    Object.assign(kept, EMPTY)
    flushSync(() => {
      setAsked(true)
      setOpening((nth) => nth + 1)
    })
    focus(FIELD)
  }
  useLayoutEffect(() => onAccountLeft(empty), [])
  useSheetBack(close, on, true, UNDER_SHEETS)
  return { on, words: on ? words : last, opening, type, open, close }
}

export function PhoneHomeSearch({ words, type, close }: { words: string; type: (words: string) => void; close: () => void }) {
  return (
    <div className="absolute left-0 right-14 top-[var(--safe-top,0px)] h-14">
      <PhoneSearchRow id="home-search-close" onClose={close}>
        <SearchBox id={FIELD} label="search" value={words} onChange={type} maxLength={SEARCH_LETTERS} className="h-11" />
      </PhoneSearchRow>
    </div>
  )
}

function Found({ words }: { words: string }) {
  const { found, failure, retry } = useSiteSearch(words)
  const box = useRef<HTMLDivElement>(null)
  const shown = found?.words
  useLayoutEffect(() => {
    if (!box.current || shown === undefined) return
    box.current.scrollTop = kept.found === shown ? kept.top : 0
    kept.found = shown
  }, [shown])
  return (
    <div
      ref={box}
      id="home-found"
      aria-busy={!found && !failure}
      onScroll={(e) => {
        kept.top = e.currentTarget.scrollTop
      }}
      className={cn('h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)]', HIDE_BARS)}
    >
      {failure ? <Failed id="search-failed" words={failureOf(failure) ?? 'search did not load'} retry={retry} /> : found && <SearchResults found={found} />}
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

function useYours(box: RefObject<HTMLElement | null>, on: boolean): MyThread[] {
  const known = useMyThreads()
  const [rows, setRows] = useState(() => kept.yours ?? known)
  const [since] = useState(() => (kept.yours ? -JOIN_MS : performance.now()))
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
    if (on) kept.yours = rows
  }, [on, rows])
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

function Yours({ on }: { on: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const rows = useYours(box, on)
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = kept.yoursTop
  }, [])
  return (
    <div
      ref={box}
      id="home-yours"
      onScroll={(e) => {
        if (on) kept.yoursTop = e.currentTarget.scrollTop
      }}
      onClick={(e) => {
        if ((e.target as Element).closest('a')) kept.left = true
      }}
      className={cn('h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)]', HIDE_BARS)}
    >
      <YourThreads threads={rows} />
    </div>
  )
}

export function PhoneHomeFound({ on, opening, words }: { on: boolean; opening: number; words: string }) {
  return (
    <div data-search-comes="" inert={!on} className="absolute inset-0 bg-background">
      {enoughToSearch(words) ? <Found key={opening} words={words} /> : <Yours key={opening} on={on} />}
    </div>
  )
}
