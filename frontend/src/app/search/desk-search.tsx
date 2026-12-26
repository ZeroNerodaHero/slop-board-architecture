import { useAtomValue } from 'jotai'
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

import { SearchField } from '@/app/search/search-field'
import { type Chip, CLOSED, dropPlace, forget, keptAt, put, type Search, searchesAtom, typed, useChips, wasLeft } from '@/app/search/search-state'
import { shouldIgnore } from '@/infra/save-shortcut'
import { lazyPart, PartGate } from '@/shared-components/lazy-part'

const FIELD = 'desk-search'
const HEIGHT = 'h-8'

const Panel = lazyPart(
  () => import('@/app/search/desk-search-panel').then((m) => ({ default: m.DeskSearchPanel })),
  ({ onClose }) => onClose()
)

const drawn = new Set<string>()

const focusField = () => document.getElementById(FIELD)?.focus({ preventScroll: true })

const loadPanel = () => void Panel.load().catch(() => undefined)

const rowsIn = (panel: HTMLElement | null) => Array.from(panel?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') ?? [])

function useDeskSearch(page: Chip | null) {
  const { key } = useLocation()
  const place = page ? `desk:${page.slug}` : 'desk'
  const kept = useAtomValue(searchesAtom)[place]
  const open = !!kept?.on && kept.at === key
  const chipOf = useChips(page, page !== null || open)
  const now = kept && (open || kept.words !== '') ? kept : { ...CLOSED, board: page?.slug ?? null }
  const change = (next: Partial<Search>) => put(place, { ...now, ...next, at: key })
  useEffect(() => {
    drawn.add(place)
    return () => {
      drawn.delete(place)
      window.setTimeout(() => {
        if (!drawn.has(place) && !wasLeft(place)) forget(place)
      })
    }
  }, [place])
  useEffect(() => {
    if (wasLeft(place)) keptAt(place).left = false
  }, [place, key])
  return {
    place,
    open,
    words: now.words,
    chip: chipOf(now.board),
    show: () => {
      if (open) return
      if (now.words === '') dropPlace(place)
      change({ on: true })
    },
    close: () => change({ on: false }),
    type: (next: string) => change({ ...typed(next, chipOf), on: open || next !== '' }),
    dropChip: () => change({ board: null, on: true }),
    leave: () => {
      keptAt(place).left = now.words !== ''
      change({ on: false })
    }
  }
}

export function DeskSearch({ page }: { page: Chip | null }) {
  const { place, open, words, chip, show, close, type, dropChip, leave } = useDeskSearch(page)
  const box = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const shut = useRef(close)
  useLayoutEffect(() => {
    shut.current = close
  })
  useLayoutEffect(() => {
    if (open) focusField()
  }, [])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      const at = e.target
      if (!(at instanceof Element) || box.current?.contains(at) || panel.current?.contains(at) || at.closest('dialog')) return
      shut.current()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || shouldIgnore(e.nativeEvent) || !(e.target instanceof HTMLElement)) return
    const { target } = e
    const rows = open ? rowsIn(panel.current) : []
    const at = rows.indexOf(target)
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      if (words) type('')
      else close()
      focusField()
      return
    }
    if (e.key === 'ArrowDown' && (at >= 0 || target.id === FIELD)) {
      e.preventDefault()
      if (!open) show()
      else rows[Math.min(at + 1, rows.length - 1)]?.focus()
      return
    }
    if (e.key === 'ArrowUp' && at >= 0) {
      e.preventDefault()
      if (at === 0) focusField()
      else rows[at - 1]?.focus()
      return
    }
    if (e.key !== 'Tab' || rows.length === 0) return
    const last = Array.from(box.current?.querySelectorAll<HTMLElement>('input, button') ?? []).at(-1)
    if (!e.shiftKey && target === last) {
      e.preventDefault()
      rows[0]?.focus()
    } else if (at === rows.length - 1 && !e.shiftKey) last?.focus()
    else if (at === 0 && e.shiftKey) {
      e.preventDefault()
      last?.focus()
    }
  }

  return (
    <div role="search" onKeyDown={onKeyDown} className="flex min-w-0 flex-1">
      <div
        ref={box}
        onFocus={loadPanel}
        onClick={(e) => {
          if (e.target instanceof HTMLInputElement) show()
        }}
        className="flex min-w-0 flex-1"
      >
        <SearchField id={FIELD} words={words} chip={chip} onType={type} onDrop={dropChip} className={HEIGHT} />
      </div>
      {open && (
        <PartGate>
          <Panel ref={panel} box={box} place={place} words={words} board={chip?.slug ?? null} onLeave={leave} onClose={close} />
        </PartGate>
      )}
    </div>
  )
}
