import { plainSnippet } from '@/app/board/post-format'
import { lastPostAt } from '@/app/board/last-post'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import type { ThreadCard } from '@/contracts/model'

export type Latest = { thread: ThreadCard; words: string; at: number; images: string[] }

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

export function latestOf(cards: readonly ThreadCard[]): Latest | null {
  const newest = [...cards].sort((a, b) => b.createdAt - a.createdAt || b.opNum - a.opNum)
  const thread = newest[0]
  if (!thread) return null
  return { thread, words: wordsOf(thread), at: Math.max(...cards.map(lastPostAt)), images: newest.flatMap((card) => card.thumb ?? []) }
}
