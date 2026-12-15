import type { FeedItem } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface GetFeedResponse {
  posts: FeedItem[]
  paused: boolean
  queued: number
}

export const endpoint = 'GET /api/feed'

export function getFeed(): GetFeedResponse {
  return { posts: boardStore.get(), paused: boardStore.paused(), queued: boardStore.queued() }
}
