import type { Board, Thread } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetThreadResponse {
  board: Board
  thread: Thread
}

export interface MineResponse {
  postIds: number[]
}

export type ThreadPage = { before: number } | { after: number } | null

function threadPath(board: string, slug: string): string {
  return `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}`
}

export function getThread(board: string, slug: string, page: ThreadPage = null): Promise<GetThreadResponse> {
  const query = !page ? '' : 'before' in page ? `?before=${page.before}` : `?after=${page.after}`
  return request<GetThreadResponse>('GET', `${threadPath(board, slug)}${query}`)
}

export function getMine(board: string, slug: string): Promise<MineResponse> {
  return request<MineResponse>('GET', `${threadPath(board, slug)}/mine`)
}
