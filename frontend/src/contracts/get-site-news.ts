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

export function getSiteNews(): Promise<GetSiteNewsResponse> {
  return request<GetSiteNewsResponse>('GET', '/api/news')
}
