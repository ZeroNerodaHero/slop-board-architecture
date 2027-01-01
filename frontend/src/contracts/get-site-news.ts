import { request, type RequestOptions } from '@/infra/api'

export interface SiteNewsPicture {
  id: string
  src: string
  width: number
  height: number
}

export interface SiteNewsPost {
  id: string
  slug: string
  title: string
  body: string
  publishedAt: number
  images?: SiteNewsPicture[]
}

export interface GetSiteNewsResponse {
  posts: SiteNewsPost[]
}

export function getSiteNews(options?: RequestOptions): Promise<GetSiteNewsResponse> {
  return request<GetSiteNewsResponse>('GET', '/api/news', undefined, options)
}
