import { request, type RequestOptions } from '@/infra/api'

export const ASKS_KEY = ['board-asks'] as const

export interface AskRequest {
  id: string
  board: string
  slug: string
  postId: number
  status: 'pending' | 'accepted' | 'declined'
  incoming: boolean
  expiresAt?: number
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

export function getAsks(options?: RequestOptions): Promise<GetAsksResponse> {
  return request<GetAsksResponse>('GET', '/api/anon-requests', undefined, options)
}

export function acceptAsk(id: string): Promise<{ name: string }> {
  return request<{ name: string }>('POST', `/api/anon-requests/${encodeURIComponent(id)}/accept`)
}

export function declineAsk(id: string): Promise<null> {
  return request<null>('POST', `/api/anon-requests/${encodeURIComponent(id)}/decline`)
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

export function leftWords(expiresAt: number | undefined, now: number): string {
  if (expiresAt === undefined) return ''
  const left = expiresAt - now
  if (left <= 0) return 'expired'
  if (left >= DAY) return `${Math.floor(left / DAY)}d left`
  if (left >= HOUR) return `${Math.floor(left / HOUR)}h left`
  return '<1h left'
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
