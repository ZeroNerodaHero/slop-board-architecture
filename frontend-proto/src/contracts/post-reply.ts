import type { PostImage } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface PostReplyBody {
  board: string
  slug: string
  text: string
  image: PostImage | null
}

export const endpoint = 'POST /api/boards/:board/threads/:slug/posts'

export function postReply(body: PostReplyBody): { ok: true } {
  boardStore.reply(body.board, body.slug, body.text, body.image)
  return { ok: true }
}
