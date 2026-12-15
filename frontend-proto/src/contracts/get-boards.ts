import { BOARDS, type Board } from './model'

export interface GetBoardsResponse {
  boards: Board[]
}

export const endpoint = 'GET /api/boards'

export function getBoards(): GetBoardsResponse {
  return { boards: BOARDS }
}
