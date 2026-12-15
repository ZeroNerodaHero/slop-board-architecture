import type { AnonRequest, CreateAnonRequestBody } from './model'
import { world } from '@/mocks/world'

export interface PostAnonRequestResponse {
  request: AnonRequest
}

export const endpoint = 'POST /api/anon/requests'

export function postAnonRequest(body: CreateAnonRequestBody): PostAnonRequestResponse {
  return { request: world.createRequest(body) }
}
