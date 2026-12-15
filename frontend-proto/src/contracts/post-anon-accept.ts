import { world } from '@/mocks/world'

export interface PostAnonAcceptBody {
  id: string
  reveal: boolean
}

export interface PostAnonAcceptResponse {
  chatId: string | null
}

export const endpoint = 'POST /api/anon/requests/:id/accept'

export function postAnonAccept(body: PostAnonAcceptBody): PostAnonAcceptResponse {
  return { chatId: world.accept(body.id, body.reveal) }
}
