import type { InfiniteData } from '@tanstack/react-query'

import type { GetGalleryResponse } from '@/contracts/get-feed'
import type { FeedPost } from '@/contracts/model'

export interface GalleryPage extends GetGalleryResponse {
  readAt: number
  round: number
}

export interface LivePost {
  post: FeedPost
  round: number
}

export type GalleryPages = InfiniteData<GalleryPage, number | null>

const KEPT_MS = 600_000
export const RETURN_ASKS = 20

export const hasMedia = (post: FeedPost): boolean => post.images.some((image) => !image.cover) || (post.file?.kind === 'video' && !post.file.cover)

export const newestPost = (posts: readonly FeedPost[]): number => posts.reduce((newest, post) => Math.max(newest, post.postId), 0)

export function addLive(live: readonly LivePost[], posts: readonly FeedPost[], first: GalleryPage, round: number): readonly LivePost[] {
  const known = newestPost(first.posts)
  const stays = live.filter((one) => one.round >= first.round)
  const held = new Set(stays.map(({ post }) => post.postId))
  const fresh = posts.filter((post) => post.postId > known && hasMedia(post) && !held.has(post.postId) && !!held.add(post.postId))
  return fresh.length > 0 ? [...fresh.map((post) => ({ post, round })), ...stays] : live
}

export const dropLive = (live: readonly LivePost[], postId: number): readonly LivePost[] => (live.some(({ post }) => post.postId === postId) ? live.filter(({ post }) => post.postId !== postId) : live)

function joinPage(held: GalleryPage, answer: GetGalleryResponse, now: number): Omit<GalleryPage, 'round'> | null {
  const { posts, next } = answer
  if (next === null || newestPost(held.posts) < next) return null
  const older = held.posts.filter((post) => post.postId < next)
  return { posts: [...posts, ...older].filter((post) => post.postId >= (held.next ?? 0)), next: held.next, readAt: older.length > 0 ? held.readAt : now }
}

const endOf = ({ posts, next }: GalleryPage): number => next ?? Math.min(...posts.map((post) => post.postId))

export async function readGalleryPage(data: GalleryPages | undefined, before: number | null, round: number, ask: (before: number | null) => Promise<GetGalleryResponse>, budget = { left: RETURN_ASKS }): Promise<GalleryPage | null> {
  const now = Date.now()
  const held = data?.pages[data.pageParams.indexOf(before)]
  const fresh = !!held && now - held.readAt < KEPT_MS
  if (fresh && before !== null) return held
  if (held && budget.left <= 0) return null
  budget.left -= 1
  let answer = await ask(before)
  while (held && answer.next !== null) {
    const joined = fresh ? joinPage(held, answer, now) : null
    if (joined) return { ...joined, round }
    if (answer.next <= endOf(held)) break
    if (budget.left <= 0) return null
    budget.left -= 1
    const more = await ask(answer.next)
    answer = { posts: [...answer.posts, ...more.posts], next: more.next }
  }
  const { next } = held ?? answer
  if (next === null || answer.next === null) return { ...answer, readAt: now, round }
  return { posts: answer.posts.filter((post) => post.postId >= next), next, readAt: now, round }
}
