import { rankThreads, type RankedThread } from '@/app/home/rank-service'

export type { RankedThread }

export function fetchRanked(limit: number): Promise<RankedThread[]> {
  return Promise.resolve(rankThreads(limit))
}
