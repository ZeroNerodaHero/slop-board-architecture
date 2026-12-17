import type { PostAccount, PostFile, PostImage, PostVoice } from '@/contracts/model'
import { boardStore } from '@/app/board/store'

export interface OpenThreadRequest {
  board: string
  subject: string
  text: string
  images: PostImage[]
  files?: PostFile[]
  voice?: PostVoice | null
  account?: PostAccount | null
  turnstileToken?: string
}

export const endpoint = 'POST /api/boards/:board/threads'

export function openThread(body: OpenThreadRequest): { ok: true; slug: string } {
  const slug = boardStore.open(body.board, body.subject, body.text, body.images, body.voice ?? null, body.account ?? null, body.files ?? [])
  return { ok: true, slug }
}
