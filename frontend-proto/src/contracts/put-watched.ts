import { world } from '@/mocks/world'

export interface PutWatchedBody {
  slug: string
  on: boolean
}

export interface PutWatchedResponse {
  ok: true
}

export const endpoint = 'PUT /api/watched/:slug'

export function putWatched(body: PutWatchedBody): PutWatchedResponse {
  world.watch(body.slug, body.on)
  return { ok: true }
}
