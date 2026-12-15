import type { DiaryEntry } from './model'
import { world } from '@/mocks/world'

export interface GetDiaryQuery {
  name: string
}

export interface GetDiaryResponse {
  entries: DiaryEntry[]
}

export const endpoint = 'GET /api/diary/:name'

export function getDiary(query: GetDiaryQuery): GetDiaryResponse {
  return { entries: world.diaryFor(query.name) }
}
