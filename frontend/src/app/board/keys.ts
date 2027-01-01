import { ASKS_KEY } from '@/contracts/ask'

export const boardKeys = {
  boards: ['boards'] as const,
  board: ['board'] as const,
  feed: ['board', 'feed'] as const,
  gallery: ['board', 'feed', 'pictures'] as const,
  threads: (board: string) => ['board', board, 'threads'] as const,
  archive: (board: string) => ['board', board, 'archive'] as const,
  thread: (board: string, slug: string) => ['board', board, 'thread', slug] as const,
  mine: (board: string, slug: string) => ['board', board, 'mine', slug] as const,
  filters: ['board-filters'] as const,
  asks: ASKS_KEY
}
