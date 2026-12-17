import { request } from '@/infra/api'

export interface SiteNewsPost {
  id: string
  title: string
  publishedAt: number
}

export interface GetSiteNewsResponse {
  posts: SiteNewsPost[]
}

export function getSiteNews(): Promise<GetSiteNewsResponse> {
  return request<GetSiteNewsResponse>('GET', '/api/news')
}
