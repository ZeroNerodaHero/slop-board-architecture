import type { FeedItem } from './model'
import { world } from '@/mocks/world'

export interface GetFeedResponse {
  posts: FeedItem[]
  paused: boolean
  queued: number
}

export const endpoint = 'GET /api/feed'

export function getFeed(): GetFeedResponse {
  return { posts: world.feed(), paused: world.paused(), queued: world.queued() }
}
