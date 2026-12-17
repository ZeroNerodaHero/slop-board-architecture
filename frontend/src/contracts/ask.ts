import { request } from '@/infra/api'

export interface AskRequest {
  board: string
  slug: string
  postId: number
  incoming: boolean
}

export interface GetAsksResponse {
  requests: AskRequest[]
}

export function ask(board: string, slug: string, postId: number, turnstileToken?: string): Promise<{ id: string }> {
  return request<{ id: string }>(
    'POST',
    `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}/posts/${postId}/ask`,
    turnstileToken ? { turnstileToken } : {}
  )
}

export function getAsks(): Promise<GetAsksResponse> {
  return request<GetAsksResponse>('GET', '/api/anon-requests')
}

export function askedPosts(asks: GetAsksResponse | undefined, board: string, slug: string): Set<number> {
  return new Set((asks?.requests ?? []).filter((item) => !item.incoming && item.board === board && item.slug === slug).map((item) => item.postId))
}
