import type { PostImage } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface OpenThreadRequest {
  board: string
  subject: string
  text: string
  image: PostImage
  author?: string
  tripcode?: string
  turnstile_token?: string
}

export const endpoint = 'POST /api/boards/:board/threads'

export function openThread(body: OpenThreadRequest): { ok: true; slug: string } {
  const slug = boardStore.open(body.board, body.subject, body.text, body.image, body.author, body.tripcode)
  return { ok: true, slug }
}
