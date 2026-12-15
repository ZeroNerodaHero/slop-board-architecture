import type { DmThread } from './model'
import { world } from '@/mocks/world'

export interface GetDmsResponse {
  threads: DmThread[]
}

export const endpoint = 'GET /api/dms'

export function getDms(): GetDmsResponse {
  return { threads: world.dms() }
}
