import type { AnonChat } from './model'
import { world } from '@/mocks/world'

export interface GetAnonChatQuery {
  id: string
}

export interface GetAnonChatResponse {
  chat: AnonChat | null
}

export const endpoint = 'GET /api/anon/chats/:id'

export function getAnonChat(query: GetAnonChatQuery): GetAnonChatResponse {
  return { chat: world.chat(query.id) ?? null }
}
