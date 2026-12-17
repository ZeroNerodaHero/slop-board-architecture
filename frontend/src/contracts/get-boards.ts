import type { Board, SiteTotals } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetBoardsResponse {
  boards: Board[]
  totals: SiteTotals
}

export function getBoards(): Promise<GetBoardsResponse> {
  return request<GetBoardsResponse>('GET', '/api/boards')
}
