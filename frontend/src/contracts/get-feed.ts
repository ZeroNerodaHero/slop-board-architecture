import type { FeedPost } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetFeedResponse {
  posts: FeedPost[]
}

export function getFeed(): Promise<GetFeedResponse> {
  return request<GetFeedResponse>('GET', '/api/feed')
}
