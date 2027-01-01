import type { FeedPost } from '@/contracts/model'
import { request, type RequestOptions } from '@/infra/api'

export interface GetFeedResponse {
  posts: FeedPost[]
}

export interface GetGalleryResponse extends GetFeedResponse {
  next: number | null
}

const GALLERY_PAGE = 48

export function getGallery(before: number | null, options?: RequestOptions): Promise<GetGalleryResponse> {
  return request<GetGalleryResponse>('GET', `/api/feed?with=pictures&limit=${GALLERY_PAGE}${before === null ? '' : `&before=${before}`}`, undefined, options)
}

export function getFeed(seen = 0, options?: RequestOptions): Promise<GetFeedResponse> {
  return request<GetFeedResponse>('GET', seen > 0 ? `/api/feed?seen=${seen}` : '/api/feed', undefined, options)
}
