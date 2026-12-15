import type { CreateThreadBody, Thread } from './model'
import { world } from '@/mocks/world'

export interface PostThreadResponse {
  thread: Thread | null
}

export const endpoint = 'POST /api/boards/:board/threads'

export function postThread(body: CreateThreadBody): PostThreadResponse {
  return { thread: world.createThread(body) }
}
