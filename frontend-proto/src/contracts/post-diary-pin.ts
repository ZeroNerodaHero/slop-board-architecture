import { world } from '@/mocks/world'

export interface PostDiaryPinBody {
  id: string
  name: string
}

export interface PostDiaryPinResponse {
  ok: true
}

export const endpoint = 'POST /api/diary/:id/pin'

export function postDiaryPin(body: PostDiaryPinBody): PostDiaryPinResponse {
  world.ensureDiary(body.name)
  world.pinDiary(body.id)
  return { ok: true }
}
