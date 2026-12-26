import { type ReactNode, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

import { SearchField } from '@/app/search/search-field'
import { Found, isLink, JOIN_MS, Yours } from '@/app/search/search-lists'
import { type Chip, dropPlace, forget, keptAt, keptOwnList, put, searchesAtom, typed, useSearch, wasLeft } from '@/app/search/search-state'
import { useRecentThreads } from '@/app/search/SearchResults'
import { store } from '@/infra/store'
import { UNDER_SHEETS, useSheetBack } from '@/shared-components/MobileSheet'
import { PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { enoughToSearch } from '@/utils/found-words'

const focus = (id: string) => document.getElementById(id)?.focus({ preventScroll: true })

export function usePhoneSearch({ place, field, opener, page = null }: { place: string; field: string; opener: string; page?: Chip | null }) {
  const { on, words, chip, opening, chipOf } = useSearch(place, page)
  const type = (next: string) => put(place, typed(next, chipOf))
  const close = () => {
    dropPlace(place)
    flushSync(() => put(place, { on: false }))
    focus(opener)
  }
  const open = () => {
    dropPlace(place)
    flushSync(() => put(place, { on: true, words: '', board: page?.slug ?? null, opening: opening + 1 }))
    focus(field)
  }
  useEffect(
    () => () => {
      const last = store.get(searchesAtom)[place]
      if (last && (!last.on || (last.words === '' && !wasLeft(place)))) forget(place)
    },
    [place]
  )
  useSheetBack(close, on, true, UNDER_SHEETS)
  return { place, field, on, words, chip, opening, type, dropChip: () => put(place, { board: null }), open, close }
}

type PhoneSearch = ReturnType<typeof usePhoneSearch>

export function PhoneSearchField({ field, words, chip, type, dropChip }: Pick<PhoneSearch, 'field' | 'words' | 'chip' | 'type' | 'dropChip'>) {
  return <SearchField id={field} words={words} chip={chip} onType={type} onDrop={dropChip} className="h-11" />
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

function useOwnList(place: string, resting: boolean): boolean {
  const none = useRecentThreads(resting).length === 0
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

export function PhoneBoardUnder({ place, page, children }: { place: string; page: Chip; children: ReactNode }) {
  const search = useSearch(place, page)
  const ownList = useOwnList(place, search.on && search.chip !== null && !enoughToSearch(search.words))
  const covered = search.on && !ownList
  return (
    <>
      <div
        inert={covered}
        onClick={(e) => {
          if (search.on && isLink(e)) Object.assign(keptAt(place), { left: true, ownList: true })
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
