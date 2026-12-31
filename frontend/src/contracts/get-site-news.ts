import { request, type RequestOptions } from '@/infra/api'

export interface SiteNewsPost {
  id: string
  slug: string
  title: string
  body: string
  publishedAt: number
}

export interface GetSiteNewsResponse {
  posts: SiteNewsPost[]
}

export function getSiteNews(options?: RequestOptions): Promise<GetSiteNewsResponse> {
  return request<GetSiteNewsResponse>('GET', '/api/news', undefined, options)
}
