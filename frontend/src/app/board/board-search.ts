import { startTransition, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { flatPost, opLines, plainSnippet } from '@/app/board/post-format'
import { arrange, type BoardView, type ViewPrefs } from '@/app/board/view-prefs'
import { allowed } from '@/app/search/found-text'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import type { ThreadCard } from '@/contracts/model'
import { onAccountLeft } from '@/infra/atoms/auth-atoms'
import { type FoundThread, type SiteAnswer, useSiteSearch } from '@/infra/site-search'
import { enoughToSearch, foundLine, wordsOf } from '@/utils/found-words'

export const STEP = 100
const AROUND = 50

const queries = new Map<string, string>()
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

onAccountLeft(() => {
  queries.clear()
  emit()
})

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

export function useBoardQuery(place: string): string {
  const read = () => queries.get(place) ?? ''
  return useSyncExternalStore(subscribe, read, read)
}

export function setBoardQuery(place: string, value: string) {
  if ((queries.get(place) ?? '') === value) return
  if (value) queries.set(place, value)
  else queries.delete(place)
  emit()
}

export const archivePlace = (slug: string) => `${slug}/archive`

export function useForgetBoardSearch(slug: string) {
  useEffect(
    () => () => {
      setBoardQuery(slug, '')
      setBoardQuery(archivePlace(slug), '')
    },
    [slug]
  )
}

export const tidy = (words: string) => words.trim().replace(/\s+/g, ' ')

const texts = new WeakMap<ThreadCard, string>()

function textOf(card: ThreadCard): string {
  const kept = texts.get(card)
  if (kept !== undefined) return kept
  const text = `${card.subject}\n${plainSnippet(card.excerpt, 140)}\n${card.opText ?? ''}`.toLowerCase()
  texts.set(card, text)
  return text
}

export function cardHolds(card: ThreadCard, query: string): boolean {
  const text = textOf(card)
  return wordsOf(query.toLowerCase()).every((word) => text.includes(word))
}

const flats = new WeakMap<ThreadCard, string>()

function flatOf(card: ThreadCard): string {
  const flat = flats.get(card) ?? flatPost(card.opText ?? card.excerpt)
  flats.set(card, flat)
  return flat
}

export const isCut = ({ opText, cut = false }: ThreadCard) => cut || opText === undefined

export function lineOf(card: ThreadCard, query: string, seen: string): string | null {
  const shown = `${card.subject}\n${seen}`.toLowerCase()
  const missing = wordsOf(query).filter((word) => !shown.includes(word.toLowerCase()))
  if (missing.length === 0) return null
  const whole = flatOf(card)
  const low = whole.toLowerCase()
  const further = missing.filter((word) => low.includes(word.toLowerCase()))
  return further.length > 0 ? foundLine(whole, further.join(' '), undefined, true) : null
}

const SEEN: Record<BoardView, (card: ThreadCard) => string> = {
  catalog: ({ excerpt }) => opLines(excerpt).slice(0, 4).join('\n').slice(0, 100),
  list: ({ opText, excerpt }) => plainSnippet(opText ?? excerpt, 300).split('\n').slice(0, 4).join('\n')
}

export const drawnLine = (card: ThreadCard, query: string, view: BoardView) => lineOf(card, query, SEEN[view](card))

export const listAllows = (card: ThreadCard, filters: BoardFilters) => allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`)

export const cleanFor = (filters: BoardFilters, view: BoardView, lines: BoardCards['lines']) => (card: ThreadCard, query: string) =>
  filters.words.length === 0 || allowed({ subject: card.subject, line: lines.get(card.slug) ?? drawnLine(card, query, view), text: card.opText ?? card.excerpt, excerpt: card.excerpt }, filters)

export const cardOf = ({ board, slug, subject, no, at, replies = 0, images = 0, lastPostAt, archivedAt, excerpt, text, thumb = null, video }: FoundThread): ThreadCard => ({
  board,
  slug,
  subject,
  opNum: no ?? 0,
  createdAt: at,
  bumpedAt: archivedAt ?? lastPostAt ?? at,
  lastPostAt: lastPostAt ?? undefined,
  replies,
  images,
  views: 0,
  sticky: false,
  sunk: false,
  excerpt: excerpt ?? text ?? '',
  thumb,
  video
})

export interface BoardCards {
  all: ThreadCard[]
  cards: ThreadCard[]
  words: string
  lines: ReadonlyMap<string, string | null>
  clean: (card: ThreadCard, query: string) => boolean
  waiting: boolean
  loaded: number
  growing: boolean
  broken: boolean
  failure: unknown
  retry: () => void
  more: boolean
  next: () => void
}

const NO_CARDS: ThreadCard[] = []
const NO_LINES: ReadonlyMap<string, string | null> = new Map()
export const NOTHING: BoardCards = { all: NO_CARDS, cards: NO_CARDS, words: '', lines: NO_LINES, clean: () => true, waiting: false, loaded: 0, growing: false, broken: false, failure: null, retry: () => undefined, more: false, next: () => undefined }

const related = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)

type Answer = Pick<SiteAnswer, 'words' | 'threads'>

const isExact = (answer: Answer | null, words: string, earlier: boolean) => answer?.words === words && !earlier

export function foundCards({ all, words, keep, lines, clean, answer, earlier }: Pick<BoardCards, 'all' | 'words' | 'lines' | 'clean'> & { keep: string; answer: Answer | null; earlier: boolean }): ThreadCard[] {
  if (!words) return all
  const slugs = new Set(isExact(answer, words, earlier) ? answer?.threads.items.map((hit) => hit.slug) : [])
  return all.filter((card) => card.slug === keep || ((cardHolds(card, words) || (slugs.has(card.slug) && (lines.has(card.slug) || isCut(card)))) && clean(card, words)))
}

export function useBoardCards({
  board,
  archive,
  unloaded,
  query,
  cards,
  prefs,
  keep,
  filters
}: {
  board: string
  archive: boolean
  unloaded: boolean
  query: string
  cards: ThreadCard[]
  prefs: ViewPrefs
  keep: string
  filters: BoardFilters
}): BoardCards {
  const words = tidy(query)
  const lowest = useMemo(() => (archive ? null : cards.reduce<number | null>((low, card) => (isCut(card) ? Math.min(low ?? card.opNum, card.opNum) : low), null)), [archive, cards])
  const asks = enoughToSearch(words) && (archive ? unloaded : lowest !== null)
  const server = useSiteSearch(asks ? words : '', board, archive)
  const given = asks && server.found && server.found.board === board && related(server.found.words.toLowerCase(), words.toLowerCase()) ? server.found : null
  const answer = useMemo(() => given && { ...given, threads: { ...given.threads, items: given.threads.items.filter((hit) => allowed(hit, filters)) } }, [given, filters])
  const hits = answer?.threads.items
  const { more, broken, next, earlier } = server
  const exact = isExact(answer, words, earlier)
  const last = given?.threads.items.at(-1)?.no ?? 0
  const further = !archive && exact && more && !broken && lowest !== null && last > lowest
  useEffect(() => {
    if (further) next()
  }, [further, last])
  const others = useMemo(() => {
    if (!archive || !hits) return null
    const held = new Set(cards.map((card) => card.slug))
    const found = hits.filter((hit) => hit.archived && !held.has(hit.slug)).map((hit) => ({ card: cardOf(hit), line: hit.line }))
    const shown = found.filter(({ card }) => listAllows(card, filters))
    return shown.length > 0 ? shown : null
  }, [archive, hits, cards, filters])
  const all = useMemo(() => (others ? arrange([...cards, ...others.map(({ card }) => card)].sort((a, b) => b.bumpedAt - a.bumpedAt), prefs) : arrange(cards, prefs)), [cards, others, prefs])
  const lines = useMemo(() => (others ? new Map(others.map(({ card, line }) => [card.slug, line])) : NO_LINES), [others])
  const clean = useMemo(() => cleanFor(filters, archive ? 'catalog' : prefs.view, lines), [filters, archive, prefs.view, lines])
  const found = useMemo(() => foundCards({ all, words, keep, lines, clean, answer, earlier }), [all, words, keep, lines, clean, answer, earlier])
  return {
    all,
    cards: found,
    words,
    lines,
    clean,
    waiting: asks && !server.failure && (!exact || further),
    loaded: given?.threads.items.length ?? 0,
    growing: archive && asks && !!answer?.threads.more,
    broken,
    failure: asks ? server.failure : null,
    retry: server.retry,
    more: archive && exact && more && !broken,
    next: () => queueMicrotask(next)
  }
}

export interface DrawnCard {
  card: ThreadCard
  hidden: boolean
  words: string
}

export interface FirstPaint {
  most: number
  late: string
}

export function drawnOf({ all, cards, words, clean }: BoardCards, rest: number, found: number, first?: FirstPaint): DrawnCard[] {
  if (!words) return all.slice(0, rest).map((card) => ({ card, hidden: false, words }))
  const asked = cards.slice(0, found)
  const near = new Set(first ? asked.slice(0, first.most) : asked)
  const before = first && new Set(first.late ? all.filter((card) => cardHolds(card, first.late) && clean(card, first.late)).slice(0, STEP) : all.slice(0, rest))
  const shown = before ? new Set(asked.filter((card) => near.has(card) || before.has(card))) : near
  return all
    .map((card) => ({ card, hidden: !shown.has(card), words: first && !near.has(card) ? first.late : words }))
    .filter(({ hidden }, i) => !hidden || i < rest)
}

function usePainted(place: string, words: string) {
  const [was, setWas] = useState({ place, words })
  if (was.place !== place || (!words && was.words)) setWas({ place, words })
  const painted = was.words === words
  useEffect(() => {
    if (painted) return
    let then: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      then = setTimeout(() => startTransition(() => setWas({ place, words })))
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(then)
    }
  }, [painted, place, words])
  return { painted, late: was.words }
}

export function reach(cards: ThreadCard[], slug: string): number {
  const at = slug ? cards.findIndex((card) => card.slug === slug) : -1
  return at < 0 ? STEP : Math.ceil((at + 1 + AROUND) / STEP) * STEP
}

const WAIT = () => undefined

export function useDrawnCards(list: BoardCards, owner: string, place: string, most: number, keep = '') {
  const [made, setMade] = useState({ owner, rest: {} as Record<string, number>, found: {} as Record<string, { words: string; count: number }> })
  if (made.owner !== owner) setMade({ owner, rest: {}, found: {} })
  const kept = made.found[place]
  const rest = Math.max(made.rest[place] ?? STEP, reach(list.all, keep))
  const found = Math.max(kept && kept.words === list.words ? kept.count : STEP, reach(list.cards, keep))
  const { words } = list
  const grow = useCallback(() => {
    setMade((was) => (words ? { ...was, found: { ...was.found, [place]: { words, count: found + STEP } } } : { ...was, rest: { ...was.rest, [place]: rest + STEP } }))
  }, [place, words, rest, found])
  const { painted, late } = usePainted(place, words)
  const drawn = useMemo(() => drawnOf(list, rest, found, painted ? undefined : { most, late }), [list.all, list.cards, words, rest, found, painted, late, most])
  return { drawn, grow: painted ? (list.cards.length > (words ? found : rest) ? grow : null) : WAIT }
}
