import { world } from '@/mocks/world'

export interface PutFiltersBody {
  board: string
  keyword?: string
  hide?: string
  unhide?: string
}

export interface PutFiltersResponse {
  ok: true
}

export const endpoint = 'PUT /api/boards/:board/filters'

export function putFilters(body: PutFiltersBody): PutFiltersResponse {
  if (body.keyword != null) world.setKeyword(body.board, body.keyword)
  if (body.hide) world.hide(body.board, body.hide)
  if (body.unhide) world.unhide(body.board, body.unhide)
  return { ok: true }
}
