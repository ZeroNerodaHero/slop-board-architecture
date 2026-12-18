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

export function getBoardThreads(): Promise<GetBoardThreadsResponse> {
  return request<GetBoardThreadsResponse>('GET', '/api/board-threads')
}
