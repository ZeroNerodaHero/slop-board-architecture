import type { CreateReplyBody, Post } from './model'
import { world } from '@/mocks/world'

export interface PostReplyResponse {
  post: Post | null
}

export const endpoint = 'POST /api/boards/:board/threads/:slug/posts'

export function postReply(body: CreateReplyBody): PostReplyResponse {
  return { post: world.createReply(body) }
}
