import { request } from '@/infra/api'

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

export function getSiteNews(): Promise<GetSiteNewsResponse> {
  return request<GetSiteNewsResponse>('GET', '/api/news')
}

export function getNewsPost(slug: string): Promise<GetNewsPostResponse> {
  return request<GetNewsPostResponse>('GET', `/api/news/${encodeURIComponent(slug)}`)
}
