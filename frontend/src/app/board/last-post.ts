import type { ThreadCard } from '@/contracts/model'

export function lastPostAt(card: ThreadCard): number {
  if (card.last) return card.last.at(-1)?.at ?? card.createdAt
  return card.lastPostAt ?? card.bumpedAt
}
