import type { Board, SiteTotals } from '@/contracts/model'
import { request } from '@/infra/api'

export interface GetBoardsResponse {
  boards: Board[]
  totals: SiteTotals
  at: number
}

export function getBoards(changed?: number): Promise<GetBoardsResponse> {
  return request<GetBoardsResponse>('GET', changed === undefined ? '/api/boards' : `/api/boards?changed=${changed}`)
}
