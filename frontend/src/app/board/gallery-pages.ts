import type { InfiniteData } from '@tanstack/react-query'

import type { GetGalleryResponse } from '@/contracts/get-feed'
import type { FeedPost } from '@/contracts/model'

export interface GalleryPage extends GetGalleryResponse {
  readAt: number
}

export type GalleryPages = InfiniteData<GalleryPage, number | null>

const KEPT_MS = 600_000
const MOST_ASKS = 4

export const hasMedia = (post: FeedPost): boolean => post.images.length > 0 || post.file?.kind === 'video'

export const newestPost = (posts: readonly FeedPost[]): number => posts.reduce((newest, post) => Math.max(newest, post.postId), 0)

export function addLive(live: readonly FeedPost[], posts: readonly FeedPost[], listed: readonly FeedPost[]): readonly FeedPost[] {
  const known = newestPost(listed)
  const held = new Set(live.map((post) => post.postId))
  const fresh = posts.filter((post) => post.postId > known && hasMedia(post) && !held.has(post.postId) && !!held.add(post.postId))
  return fresh.length > 0 ? [...fresh, ...live] : live
}

function joinPage(held: GalleryPage, answer: GetGalleryResponse, now: number): GalleryPage | null {
  const { posts, next } = answer
  if (next === null || newestPost(held.posts) < next) return null
  const older = held.posts.filter((post) => post.postId < next)
  return { posts: [...posts, ...older].filter((post) => post.postId >= (held.next ?? 0)), next: held.next, readAt: older.length > 0 ? held.readAt : now }
}

export async function readGalleryPage(data: GalleryPages | undefined, before: number | null, ask: (before: number | null) => Promise<GetGalleryResponse>): Promise<GalleryPage> {
  const now = Date.now()
  const at = data ? data.pageParams.indexOf(before) : -1
  const page = data?.pages[at]
  const held = page && now - page.readAt < KEPT_MS ? page : null
  if (held && before !== null) return held
  let answer = await ask(before)
  for (let asks = 1; held && answer.next !== null; asks += 1) {
    const joined = joinPage(held, answer, now)
    if (joined) return joined
    if (asks === MOST_ASKS) break
    const more = await ask(answer.next)
    answer = { posts: [...answer.posts, ...more.posts], next: more.next }
  }
  return { ...answer, readAt: now }
}
