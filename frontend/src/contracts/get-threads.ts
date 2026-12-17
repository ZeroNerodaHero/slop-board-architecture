import type { Board, ThreadCard } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetThreadsResponse {
  board: Board
  threads: ThreadCard[]
  next: string | null
}

function listPath(board: string, list: 'threads' | 'archive', cursor: string | null): string {
  const path = `/api/boards/${encodeURIComponent(board)}/${list}`
  return cursor ? `${path}?cursor=${encodeURIComponent(cursor)}` : path
}

export function getThreads(board: string, cursor: string | null = null): Promise<GetThreadsResponse> {
  return request<GetThreadsResponse>('GET', listPath(board, 'threads', cursor))
}

export function getArchive(board: string, cursor: string | null = null): Promise<GetThreadsResponse> {
  return request<GetThreadsResponse>('GET', listPath(board, 'archive', cursor))
}
