import type { FeedPost } from '@/contracts/model'
import { request, type RequestOptions } from '@/infra/api'

export interface GetFeedResponse {
  posts: FeedPost[]
}

export function getFeed(seen = 0, options?: RequestOptions): Promise<GetFeedResponse> {
  return request<GetFeedResponse>('GET', seen > 0 ? `/api/feed?seen=${seen}` : '/api/feed', undefined, options)
}
