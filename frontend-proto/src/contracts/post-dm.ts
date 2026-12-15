import type { SendDmBody } from './model'
import { world } from '@/mocks/world'

export interface PostDmResponse {
  ok: true
}

export const endpoint = 'POST /api/dm/:name/messages'

export function postDm(body: SendDmBody): PostDmResponse {
  world.sendDm(body)
  return { ok: true }
}
