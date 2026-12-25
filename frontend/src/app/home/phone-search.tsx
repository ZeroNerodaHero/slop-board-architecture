import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { failureOf } from '@/app/board/failure'
import { Failed } from '@/app/home/phone-lists'
import { SearchResults } from '@/app/search/SearchResults'
import { onAccountLeft } from '@/infra/atoms/auth-atoms'
import { SEARCH_LETTERS, useSiteSearch } from '@/infra/site-search'
import { UNDER_SHEETS, useSheetBack } from '@/shared-components/MobileSheet'
import { PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { SearchBox } from '@/shared-components/SearchBox'
import { cn } from '@/utils/cn'
import { enoughToSearch } from '@/utils/found-words'
import { HIDE_BARS } from '@/utils/hide-bars'

export const HOME_SEARCH_OPENER = 'home-search-open'
const FIELD = 'home-search'

const EMPTY = { words: '', found: '', top: 0 }
const kept = { ...EMPTY }

onAccountLeft(() => Object.assign(kept, EMPTY))

const focus = (id: string) => document.getElementById(id)?.focus({ preventScroll: true })

export function useHomeSearch() {
  const [words, setWords] = useState(kept.words)
  const [asked, setAsked] = useState(false)
  const on = asked || words !== ''
  const type = (next: string) => {
    kept.words = next
    setWords(next)
    setAsked(true)
  }
  const empty = () => {
    setWords('')
    setAsked(false)
  }
  const close = () => {
    Object.assign(kept, EMPTY)
    flushSync(empty)
    focus(HOME_SEARCH_OPENER)
  }
  const open = () => {
    flushSync(() => setAsked(true))
    focus(FIELD)
  }
  useLayoutEffect(() => onAccountLeft(empty), [])
  useSheetBack(close, on, true, UNDER_SHEETS)
  return { on, words, type, open, close }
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

export function PhoneHomeFound({ words }: { words: string }) {
  return <div className="absolute inset-0 bg-background">{enoughToSearch(words) && <Found words={words} />}</div>
}
