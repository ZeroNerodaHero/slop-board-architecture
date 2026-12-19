import { request } from '@/infra/api'

export const ASKS_KEY = ['board-asks'] as const

export interface AskRequest {
  id: string
  board: string
  slug: string
  postId: number
  status: 'pending' | 'accepted' | 'declined'
  incoming: boolean
  from?: AskFrom | null
}

export interface AskFrom {
  name: string
  avatar: number | null
  verified: boolean
}

export interface GetAsksResponse {
  requests: AskRequest[]
}

export function ask(board: string, slug: string, postId: number): Promise<{ id: string }> {
  return request<{ id: string }>('POST', `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}/posts/${postId}/ask`)
}

export function getAsks(): Promise<GetAsksResponse> {
  return request<GetAsksResponse>('GET', '/api/anon-requests')
}

export function acceptAsk(id: string): Promise<{ name: string }> {
  return request<{ name: string }>('POST', `/api/anon-requests/${encodeURIComponent(id)}/accept`)
}

export function declineAsk(id: string): Promise<null> {
  return request<null>('POST', `/api/anon-requests/${encodeURIComponent(id)}/decline`)
}

export function cancelAsk(id: string): Promise<null> {
  return request<null>('POST', `/api/anon-requests/${encodeURIComponent(id)}/cancel`)
}

export function outgoingAsks(asks: GetAsksResponse | undefined): AskRequest[] {
  return (asks?.requests ?? []).filter((item) => !item.incoming && item.status === 'pending')
}

export function incomingAsks(asks: GetAsksResponse | undefined): AskRequest[] {
  return (asks?.requests ?? []).filter((item) => item.incoming && item.status === 'pending')
}
