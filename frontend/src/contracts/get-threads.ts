import type { ThreadCard } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface GetThreadsResponse {
  active: ThreadCard[]
  archived: ThreadCard[]
}

export const endpoint = 'GET /api/boards/:board/threads'
export const archiveEndpoint = 'GET /api/boards/:board/archive'

export function getThreads(board: string): GetThreadsResponse {
  return boardStore.threadsFor(board)
}
