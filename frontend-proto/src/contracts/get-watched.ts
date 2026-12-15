import { world } from '@/mocks/world'

export interface WatchedRow {
  slug: string
  board: string
  subject: string
  unread: number
}

export interface GetWatchedResponse {
  threads: WatchedRow[]
}

export const endpoint = 'GET /api/watched'

export function getWatched(): GetWatchedResponse {
  const threads = Object.keys(world.get().watched).flatMap((slug) => {
    const thread = world.get().threads.find((item) => item.slug === slug)
    if (!thread) return []
    return [{ slug, board: thread.board, subject: thread.subject, unread: world.unread(slug) }]
  })
  return { threads }
}
