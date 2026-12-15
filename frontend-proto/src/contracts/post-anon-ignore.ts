import { world } from '@/mocks/world'

export interface PostAnonIgnoreBody {
  id: string
}

export interface PostAnonIgnoreResponse {
  ok: true
}

export const endpoint = 'POST /api/anon/requests/:id/ignore'

export function postAnonIgnore(body: PostAnonIgnoreBody): PostAnonIgnoreResponse {
  world.ignore(body.id)
  return { ok: true }
}
