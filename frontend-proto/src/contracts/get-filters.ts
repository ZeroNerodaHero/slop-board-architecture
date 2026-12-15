import type { Filter } from './model'
import { world } from '@/mocks/world'

export interface GetFiltersQuery {
  board: string
}

export interface GetFiltersResponse {
  filter: Filter
}

export const endpoint = 'GET /api/boards/:board/filters'

export function getFilters(query: GetFiltersQuery): GetFiltersResponse {
  return { filter: world.filter(query.board) }
}
