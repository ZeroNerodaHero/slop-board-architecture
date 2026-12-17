import type { PostAccount, PostFile, PostImage, PostVoice } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface PostReplyBody {
  board: string
  slug: string
  text: string
  images: PostImage[]
  files?: PostFile[]
  voice?: PostVoice | null
  account?: PostAccount | null
  replyTo?: number | null
}

export const endpoint = 'POST /api/boards/:board/threads/:slug/posts'

export function postReply(body: PostReplyBody): { ok: true; id: number } {
  const id = boardStore.reply(body.board, body.slug, body.text, body.images, body.voice ?? null, body.account ?? null, body.replyTo ?? null, body.files ?? [])
  return { ok: true, id }
}
