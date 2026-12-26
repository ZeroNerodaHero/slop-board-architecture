import { useAtomValue } from 'jotai'
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { SearchField } from '@/app/search/search-field'
import { type Chip, CLOSED, dropUnder, forget, keptAt, keptUnder, put, type Search, searchesAtom, typed, useChips } from '@/app/search/search-state'
import { useIsMobile } from '@/infra/mobile'
import { shouldIgnore } from '@/infra/save-shortcut'
import { lazyPart, PartGate } from '@/shared-components/lazy-part'

const FIELD = 'desk-search'

const Results = lazyPart(
  () => import('@/app/search/desk-results').then((m) => ({ default: m.DeskResults })),
  ({ onClose }) => onClose()
)

const focusField = () => document.getElementById(FIELD)?.focus({ preventScroll: true })

const loadResults = () => void Results.load().catch(() => undefined)

function useDeskSearch(page: Chip | null) {
  const place = `desk:${useLocation().key}`
  const kept = useAtomValue(searchesAtom)[place]
  const mobile = useIsMobile()
  const open = !!kept?.on && !mobile
  const chipOf = useChips(null, page === null && open)
  const now = kept ?? CLOSED
  const change = (next: Partial<Search>) => put(place, { ...now, ...next })
  return {
    place,
    open,
    words: now.words,
    chip: page ?? chipOf(now.board),
    show: () => {
      if (!open) change({ on: true })
    },
    close: () => forget(place),
    type: (next: string) => change({ ...(page ? { words: next } : typed(next, chipOf)), on: open || next !== '' }),
    dropChip: page ? undefined : () => change({ board: null, on: true })
  }
}

export function DeskSearch({ page }: { page: Chip | null }) {
  const { open, words, chip, show, close, type, dropChip } = useDeskSearch(page)
  useLayoutEffect(() => {
    if (open) focusField()
  }, [])

  return (
    <div
      role="search"
      onFocus={loadResults}
      onClick={(e) => {
        if (e.target instanceof HTMLInputElement) show()
      }}
      onKeyDown={(e) => {
        if (open || e.key !== 'ArrowDown' || !(e.target instanceof HTMLInputElement) || shouldIgnore(e.nativeEvent)) return
        e.preventDefault()
        show()
      }}
      className="flex min-w-0 flex-1"
    >
      <SearchField id={FIELD} words={words} chip={chip} onType={type} onDrop={dropChip} onClose={open ? close : undefined} className="h-8" />
    </div>
  )
}

type Told = (title: string | null) => void

export function DeskArea({ page, covered = false, over, rest, onTitle }: { page: Chip | null; covered?: boolean; over?: boolean; rest?: () => number | undefined; onTitle?: Told }) {
  const { place, open, words, chip, close, type } = useDeskSearch(page)
  return (
    open && (
      <PartGate>
        <Results key={place} field={FIELD} place={place} words={words} board={chip?.slug ?? null} only={page?.slug} covered={covered} over={over} rest={rest} onTitle={onTitle} onType={type} onClose={close} />
      </PartGate>
    )
  )
}

export function DeskTitle({ title }: { title: string }) {
  return <h2 className="mr-auto min-w-0 truncate pl-1 text-sm font-semibold text-textSecondary">{title}</h2>
}

export function DeskPage({ children }: { children: ReactNode }) {
  const { place, open } = useDeskSearch(null)
  const [title, setTitle] = useState<string | null>(null)
  const under = useRef<number | null>(null)
  const covered = title !== null
  const onTitle = useCallback(
    (next: string | null) => {
      if (next !== null) keptAt(place).under ??= window.scrollY
      setTitle(next)
    },
    [place]
  )
  useLayoutEffect(() => {
    if (covered || (open && under.current === null)) {
      under.current = keptUnder(place) ?? under.current
      return
    }
    if (under.current === null) return
    window.scrollTo(0, under.current)
    under.current = null
    dropUnder(place)
  }, [covered, open, place])
  return (
    <>
      <div data-desk-page="" className={covered ? 'hidden' : 'contents'}>{children}</div>
      <DeskArea page={null} covered={covered} onTitle={onTitle} />
    </>
  )
}
