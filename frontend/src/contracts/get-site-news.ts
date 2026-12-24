import { request, type RequestOptions } from '@/infra/api'

export interface SiteNewsPost {
  id: string
  slug: string
  title: string
  body: string
  href: string | null
  publishedAt: number
}

export interface GetSiteNewsResponse {
  posts: SiteNewsPost[]
}

export interface GetNewsPostResponse {
  post: SiteNewsPost
}

export function getSiteNews(options?: RequestOptions): Promise<GetSiteNewsResponse> {
  return request<GetSiteNewsResponse>('GET', '/api/news', undefined, options)
}

export function getNewsPost(slug: string, options?: RequestOptions): Promise<GetNewsPostResponse> {
  return request<GetNewsPostResponse>('GET', `/api/news/${encodeURIComponent(slug)}`, undefined, options)
}
