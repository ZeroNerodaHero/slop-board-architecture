import type { PostImage } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface PostReplyBody {
  board: string
  slug: string
  text: string
  imageId?: string | null
  image?: PostImage | null
  trip?: string | null
  tripcode?: string
  turnstileToken?: string
  author?: string
}

export const endpoint = 'POST /api/boards/:board/threads/:slug/posts'

export function postReply(body: PostReplyBody): { ok: true } {
  boardStore.reply(body.board, body.slug, body.text, body.image ?? null, body.author, body.trip ?? body.tripcode)
  return { ok: true }
}
