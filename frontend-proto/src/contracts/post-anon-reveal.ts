import { world } from '@/mocks/world'

export interface PostAnonRevealBody {
  id: string
}

export interface PostAnonRevealResponse {
  ok: true
}

export const endpoint = 'POST /api/anon/chats/:id/reveal'

export function postAnonReveal(body: PostAnonRevealBody): PostAnonRevealResponse {
  world.reveal(body.id)
  return { ok: true }
}
