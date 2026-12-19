import type { GetBoardsResponse } from '@/contracts/get-boards'
import type { Board, BoardCounts, SiteTotals } from '@/contracts/model'

const KEYS = ['threads', 'posts', 'images', 'archived'] as const

export function keepNewest(held: Map<string, BoardCounts>, counts: BoardCounts): boolean {
  const seen = held.get(counts.board)
  if (seen && seen.at >= counts.at) return false
  held.set(counts.board, { board: counts.board, threads: counts.threads, posts: counts.posts, images: counts.images, archived: counts.archived, at: counts.at })
  return true
}

function same(board: SiteTotals, counts: SiteTotals): boolean {
  return KEYS.every((key) => board[key] === counts[key])
}

function totalsOf(boards: readonly Board[]): SiteTotals {
  const totals: SiteTotals = { threads: 0, posts: 0, images: 0, archived: 0 }
  for (const board of boards) for (const key of KEYS) totals[key] += board[key]
  return totals
}

export function applyCounts<T extends GetBoardsResponse | undefined>(data: T, held: ReadonlyMap<string, BoardCounts>): T {
  if (!data) return data
  let changed = false
  const boards = data.boards.map((board) => {
    const counts = held.get(board.slug)
    if (!counts || counts.at <= (data.at ?? 0) || same(board, counts)) return board
    changed = true
    return { ...board, threads: counts.threads, posts: counts.posts, images: counts.images, archived: counts.archived }
  })
  return changed ? { ...data, boards, totals: totalsOf(boards) } : data
}

export function archivedMoved(before: GetBoardsResponse | undefined, after: GetBoardsResponse | undefined): string[] {
  if (!before || !after || before === after) return []
  const was = new Map(before.boards.map((board) => [board.slug, board.archived]))
  return after.boards.filter((board) => was.has(board.slug) && was.get(board.slug) !== board.archived).map((board) => board.slug)
}
