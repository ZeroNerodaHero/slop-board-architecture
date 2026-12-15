import type { AnonRequest } from './model'
import { world } from '@/mocks/world'

export interface GetAnonRequestsResponse {
  requests: AnonRequest[]
}

export const endpoint = 'GET /api/anon/requests'

export function getAnonRequests(): GetAnonRequestsResponse {
  return { requests: world.requests() }
}
