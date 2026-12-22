import type { Board, ThreadCard } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetThreadsResponse {
  board: Board
  threads: ThreadCard[]
  next: string | null
}

function listPath(board: string, list: 'threads' | 'archive', cursor: string | null, seen = 0): string {
  const query = [cursor ? `cursor=${encodeURIComponent(cursor)}` : '', seen > 0 ? `seen=${seen}` : ''].filter(Boolean).join('&')
  return `/api/boards/${encodeURIComponent(board)}/${list}${query && `?${query}`}`
}

export function getThreads(board: string, cursor: string | null, seen = 0): Promise<GetThreadsResponse> {
  return request<GetThreadsResponse>('GET', listPath(board, 'threads', cursor, seen))
}

export function getArchive(board: string, cursor: string | null): Promise<GetThreadsResponse> {
  return request<GetThreadsResponse>('GET', listPath(board, 'archive', cursor))
}
