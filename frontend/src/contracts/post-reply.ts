import type { Post, WriteBody } from '@/contracts/model'
import { request } from '@/infra/api'

export interface PostReplyResponse {
  post: Post
  closed: boolean
  sunk: boolean
}

export function postReply(board: string, slug: string, body: WriteBody): Promise<PostReplyResponse> {
  return request<PostReplyResponse>('POST', `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}/posts`, body)
}
