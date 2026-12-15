import type { AnonChat } from './model'
import { world } from '@/mocks/world'

export interface GetAnonChatsResponse {
  chats: AnonChat[]
}

export const endpoint = 'GET /api/anon/chats'

export function getAnonChats(): GetAnonChatsResponse {
  return { chats: world.chats() }
}
