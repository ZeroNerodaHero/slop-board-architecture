import type { Post, WriteBody } from '@/contracts/model'
import { request } from '@/infra/api'

export interface PostReplyResponse {
  post: Post
}

export function postReply(board: string, slug: string, body: WriteBody, key: string): Promise<PostReplyResponse> {
  return request<PostReplyResponse>('POST', `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}/posts`, body, { headers: { 'idempotency-key': key } })
}
