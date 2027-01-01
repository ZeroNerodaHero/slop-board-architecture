import type { FeedPost } from '@/contracts/model'
import { request, type RequestOptions } from '@/infra/api'

export interface GetFeedResponse {
  posts: FeedPost[]
}

export interface MediaTotals {
  images: number
  videos: number
  bytes: number | null
  upTo: number
}

export interface GetGalleryResponse extends GetFeedResponse {
  media?: MediaTotals | null
}

export function getGallery(options?: RequestOptions): Promise<GetGalleryResponse> {
  return request<GetGalleryResponse>('GET', '/api/feed?with=pictures', undefined, options)
}

export function getFeed(seen = 0, options?: RequestOptions): Promise<GetFeedResponse> {
  return request<GetFeedResponse>('GET', seen > 0 ? `/api/feed?seen=${seen}` : '/api/feed', undefined, options)
}
