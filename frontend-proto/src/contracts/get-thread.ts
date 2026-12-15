import type { Thread } from './model'
import { world } from '@/mocks/world'

export interface GetThreadQuery {
  board: string
  slug: string
}

export interface GetThreadResponse {
  thread: Thread | null
  anon: string
}

export const endpoint = 'GET /api/boards/:board/threads/:slug'

export function getThread(query: GetThreadQuery): GetThreadResponse {
  return { thread: world.thread(query.board, query.slug) ?? null, anon: world.anon(query.board, query.slug) }
}
