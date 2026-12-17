import type { Post, WriteBody } from '@/contracts/model'
import { request } from '@/infra/api'

export interface OpenThreadResponse {
  thread: { slug: string; subject: string; posts: Post[] }
  post: Post
}

export function openThread(board: string, body: WriteBody): Promise<OpenThreadResponse> {
  return request<OpenThreadResponse>('POST', `/api/boards/${encodeURIComponent(board)}/threads`, body)
}
