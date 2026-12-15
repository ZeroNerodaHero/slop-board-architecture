import type { Note } from './model'
import { world } from '@/mocks/world'

export interface GetNotificationsResponse {
  items: Note[]
}

export const endpoint = 'GET /api/notifications'

export function getNotifications(): GetNotificationsResponse {
  return { items: world.notes() }
}
