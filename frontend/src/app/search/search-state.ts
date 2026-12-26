import { atom, useAtomValue } from 'jotai'

import { useBoards } from '@/app/board/data'
import { useFilters } from '@/app/board/prefs'
import type { Board } from '@/contracts/model'
import { onAccountLeft } from '@/infra/atoms/auth-atoms'
import type { Favorite } from '@/infra/favorites'
import type { MyThread } from '@/infra/my-threads'
import { store } from '@/infra/store'
import { namedBoard } from '@/utils/found-words'

export interface Search {
  on: boolean
  words: string
  board: string | null
  opening: number
}

export const CLOSED: Search = { on: false, words: '', board: null, opening: 0 }
const EMPTY = { found: '', top: 0, left: false, yours: null as MyThread[] | null, favorites: null as Favorite[] | null, yoursTop: 0, ownList: false, under: null as number | null }

export const searchesAtom = atom<Record<string, Search>>({})
const places = new Map<string, typeof EMPTY>()

export function keptAt(place: string) {
  const kept = places.get(place) ?? { ...EMPTY }
  places.set(place, kept)
  return kept
}

export function put(place: string, change: Partial<Search>) {
  const all = store.get(searchesAtom)
  store.set(searchesAtom, { ...all, [place]: { ...(all[place] ?? CLOSED), ...change } })
}

export function forget(place: string) {
  places.delete(place)
  const { [place]: _, ...rest } = store.get(searchesAtom)
  store.set(searchesAtom, rest)
}

export const dropPlace = (place: string) => void places.delete(place)

export const wasLeft = (place: string) => places.get(place)?.left ?? false

export const keptUnder = (place: string) => places.get(place)?.under ?? null

export function dropUnder(place: string) {
  const kept = places.get(place)
  if (kept) kept.under = null
}

export const keptOwnList = (place: string) => places.get(place)?.ownList ?? false

onAccountLeft(() => {
  places.clear()
  store.set(searchesAtom, {})
})

export type Chip = Pick<Board, 'slug' | 'hue'>

export function useChips(page: Chip | null, asks = true) {
  const { data } = useBoards()
  const { hiddenBoards = [] } = useFilters(asks)
  const listed = data?.boards ?? (page ? [page] : [])
  return (slug: string | null): Chip | null => (slug !== null && !hiddenBoards.includes(slug) && listed.find((board) => board.slug === slug)) || null
}

export function useSearch(place: string, page: Chip | null) {
  const search = useAtomValue(searchesAtom)[place] ?? CLOSED
  const chipOf = useChips(page)
  return { ...search, chip: chipOf(search.board), chipOf }
}

export function typed(next: string, chipOf: (slug: string | null) => Chip | null): Partial<Search> {
  const named = namedBoard(next, (slug) => chipOf(slug) !== null)
  return named ? { words: named.rest, board: named.slug } : { words: next }
}
