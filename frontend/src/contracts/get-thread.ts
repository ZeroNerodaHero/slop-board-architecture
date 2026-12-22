import type { Board, Thread } from '@/contracts/model'
import { request } from '@/infra/api'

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

export function getThread(board: string, slug: string, after: number, seen = after): Promise<GetThreadResponse> {
  return request<GetThreadResponse>('GET', `${threadPath(board, slug)}?after=${after}${seen > after ? `&seen=${seen}` : ''}`)
}

export function getMine(board: string, slug: string): Promise<MineResponse> {
  return request<MineResponse>('GET', `${threadPath(board, slug)}/mine`)
}

export function viewThread(board: string, slug: string): Promise<null> {
  return request<null>('POST', `${threadPath(board, slug)}/views`)
}
