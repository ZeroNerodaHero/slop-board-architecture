import type { WriteBody } from '@/contracts/model'
import { request } from '@/infra/api'

export interface OpenThreadResponse {
  thread: { slug: string }
}

export function openThread(board: string, body: WriteBody, key: string): Promise<OpenThreadResponse> {
  return request<OpenThreadResponse>('POST', `/api/boards/${encodeURIComponent(board)}/threads`, body, { headers: { 'idempotency-key': key } })
}
