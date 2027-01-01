import type { Thread, ThreadCard } from '@/contracts/model'

export function lastPostAt(card: ThreadCard): number {
  if (card.last) return card.last.at(-1)?.at ?? card.createdAt
  return card.lastPostAt ?? card.bumpedAt
}

export interface Counts {
  replies: number
  images: number
  views?: number
  at: number
}

function mostViews(...known: unknown[]): { views?: number } {
  const numbers = known.filter((views) => typeof views === 'number')
  return numbers.length > 0 ? { views: Math.max(...numbers) } : {}
}

export function threadCounts(thread: Thread | null, card: ThreadCard | undefined, fresh: boolean): Counts | null {
  const at = thread?.hasMoreAfter ? thread.lastPostAt : thread?.posts.at(-1)?.at
  const views = mostViews(thread?.views, card?.views)
  const ahead = !!card && !fresh && lastPostAt(card) > (at ?? 0)
  if (thread && at !== undefined && !ahead) return { replies: thread.replies, images: thread.images, ...views, at }
  return card ? { replies: card.replies, images: card.images, ...views, at: lastPostAt(card) } : null
}
