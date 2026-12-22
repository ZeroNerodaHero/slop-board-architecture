import type { ThreadCard } from '@/contracts/model'
import { request } from '@/infra/api'

export interface BoardThreads {
  slug: string
  threads: ThreadCard[]
  next: string | null
}

export interface GetBoardThreadsResponse {
  boards: BoardThreads[]
}

export function getBoardThreads(seen = 0): Promise<GetBoardThreadsResponse> {
  return request<GetBoardThreadsResponse>('GET', `/api/board-threads${seen > 0 ? `?seen=${seen}` : ''}`)
}
