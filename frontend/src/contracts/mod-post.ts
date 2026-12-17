export type ModAction = 'delete' | 'close' | 'sink'

export interface ModPostRequest {
  id: number
  action: ModAction
}

export const endpoint = 'DELETE /api/admin/boards/:slug/threads/:thread/posts/:postId'
