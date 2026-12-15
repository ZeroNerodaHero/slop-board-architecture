import type { Thread } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface GetThreadResponse {
  thread: Thread | null
}

export const endpoint = 'GET /api/boards/:board/threads/:slug'

export function getThread(board: string, slug: string): GetThreadResponse {
  return { thread: boardStore.thread(board, slug) }
}
