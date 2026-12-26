import type { FeedPost } from '@/contracts/model'

export function stillPosts(held: readonly FeedPost[], posts: readonly FeedPost[]): FeedPost[] {
  const now = new Map(posts.map((post) => [post.postId, post]))
  const oldest = Math.min(...now.keys())
  return held.flatMap((post) => now.get(post.postId) ?? (now.size > 0 && post.postId < oldest ? post : []))
}
