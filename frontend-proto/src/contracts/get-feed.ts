import type { FeedItem } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface GetFeedResponse {
  posts: FeedItem[]
  next: number | null
}

export const endpoint = 'GET /api/feed'

export function getFeed(): GetFeedResponse {
  const posts = boardStore.get()
  return { posts, next: posts.length ? posts[posts.length - 1]!.postId : null }
}
