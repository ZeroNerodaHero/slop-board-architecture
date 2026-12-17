import type { Thread } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetThreadResponse {
  thread: Thread
}

export interface MineResponse {
  postIds: number[]
}

function threadPath(board: string, slug: string): string {
  return `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}`
}

export function getThread(board: string, slug: string, before: number | null = null): Promise<GetThreadResponse> {
  return request<GetThreadResponse>('GET', before === null ? threadPath(board, slug) : `${threadPath(board, slug)}?before=${before}`)
}

export function getMine(board: string, slug: string): Promise<MineResponse> {
  return request<MineResponse>('GET', `${threadPath(board, slug)}/mine`)
}
