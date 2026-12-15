import type { ThreadCard } from './model'
import { world } from '@/mocks/world'

export interface GetThreadsQuery {
  board: string
}

export interface GetThreadsResponse {
  board: string
  active: ThreadCard[]
  archived: ThreadCard[]
}

export const endpoint = 'GET /api/boards/:board/threads'

export function getThreads(query: GetThreadsQuery): GetThreadsResponse {
  const lists = world.threadsFor(query.board)
  return { board: query.board, ...lists }
}
