import type { CreateDiaryBody, DiaryEntry } from './model'
import { world } from '@/mocks/world'

export interface PostDiaryResponse {
  entry: DiaryEntry
}

export const endpoint = 'POST /api/diary'

export function postDiary(body: CreateDiaryBody): PostDiaryResponse {
  return { entry: world.addDiary(body) }
}
