import { world } from '@/mocks/world'

export interface PostNotificationReadBody {
  id: string
}

export interface PostNotificationReadResponse {
  ok: true
}

export const endpoint = 'POST /api/notifications/:id/read'

export function postNotificationRead(body: PostNotificationReadBody): PostNotificationReadResponse {
  world.readNote(body.id)
  return { ok: true }
}
