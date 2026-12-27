import type { Board, Thread } from '@/contracts/model'
import { request, type RequestOptions } from '@/infra/api'

export interface GetThreadResponse {
  board: Board
  thread: Thread
}

export interface MineResponse {
  postIds: number[]
}

function threadPath(board: string, slug: string): string {
  return `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}`
}

export function getThread(board: string, slug: string, after: number, seen = after, options?: RequestOptions): Promise<GetThreadResponse> {
  return request<GetThreadResponse>('GET', `${threadPath(board, slug)}?after=${after}${seen > after ? `&seen=${seen}` : ''}`, undefined, options)
}

export function getMine(board: string, slug: string, options?: RequestOptions): Promise<MineResponse> {
  return request<MineResponse>('GET', `${threadPath(board, slug)}/mine`, undefined, options)
}

export function viewThread(board: string, slug: string): Promise<null> {
  return request<null>('POST', `${threadPath(board, slug)}/views`)
}
