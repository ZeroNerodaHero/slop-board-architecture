export type ModAction = 'delete' | 'close' | 'sink'

export interface ModPostRequest {
  id: number
  action: ModAction
}

export const endpoint = 'POST /api/admin/boards/posts/:id'
