import { plainSnippet } from '@/app/board/post-format'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import type { ThreadCard } from '@/contracts/model'

export type Latest = { thread: ThreadCard; words: string; image: string | null }

const TRIES = 8
const NONE: ReadonlySet<string> = new Set()

function wordsOf(card: ThreadCard): string {
  const line = plainSnippet(card.excerpt, 140)
    .split('\n')
    .map((part) => part.trim())
    .find(Boolean)
  return card.subject.trim() || line || `no.${card.opNum}`
}

export function allowedCards(cards: readonly ThreadCard[], filters: BoardFilters): ThreadCard[] {
  return cards.filter((card) => allows(filters, `${card.subject} ${plainSnippet(card.excerpt, 140)}`))
}

export function latestOf(cards: readonly ThreadCard[], broken = NONE): Latest | null {
  const newest = [...cards].sort((a, b) => b.createdAt - a.createdAt || b.opNum - a.opNum)
  const thread = newest[0]
  if (!thread) return null
  const pictures = newest.flatMap((card) => card.thumb ?? []).slice(0, TRIES)
  return { thread, words: wordsOf(thread), image: pictures.find((src) => !broken.has(src)) ?? null }
}
