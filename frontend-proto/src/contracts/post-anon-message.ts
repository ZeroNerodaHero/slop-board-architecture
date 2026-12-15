import type { SendAnonBody } from './model'
import { world } from '@/mocks/world'

export interface PostAnonMessageResponse {
  ok: true
}

export const endpoint = 'POST /api/anon/chats/:id/messages'

export function postAnonMessage(body: SendAnonBody): PostAnonMessageResponse {
  world.sendAnon(body)
  return { ok: true }
}
