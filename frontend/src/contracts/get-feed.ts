import type { FeedPost } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetFeedResponse {
  posts: FeedPost[]
  next: number | null
}

export function getFeed(board: string | null = null, before: number | null = null): Promise<GetFeedResponse> {
  const query = new URLSearchParams()
  if (board) query.set('board', board)
  if (before !== null) query.set('before', String(before))
  const tail = query.toString()
  return request<GetFeedResponse>('GET', tail ? `/api/feed?${tail}` : '/api/feed')
}
