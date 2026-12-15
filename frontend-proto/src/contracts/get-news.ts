import type { NewsItem } from './model'
import { world } from '@/mocks/world'

export interface GetNewsResponse {
  items: NewsItem[]
}

export const endpoint = 'GET /api/news'

export function getNews(): GetNewsResponse {
  return { items: world.news() }
}
