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

export type SiteNewsTitle = Pick<SiteNewsPost, 'id' | 'slug' | 'title' | 'publishedAt'>

export interface GetSiteNewsResponse {
  posts: SiteNewsPost[]
  next?: string | null
  at?: string | null
}

export const NEWS_PAGE = 8
export const NEWS_MOST = 200

export function getSiteNews(options?: RequestOptions): Promise<GetSiteNewsResponse> {
  return request<GetSiteNewsResponse>('GET', `/api/news?limit=${NEWS_PAGE}`, undefined, options)
}

export function getOlderNews(before: string, at?: string, options?: RequestOptions): Promise<GetSiteNewsResponse> {
  const query = new URLSearchParams({ limit: String(NEWS_PAGE), before, ...(at ? { at } : {}) })
  return request<GetSiteNewsResponse>('GET', `/api/news?${query}`, undefined, options)
}

export async function getNewsTitles(): Promise<SiteNewsTitle[]> {
  return (await request<{ titles?: SiteNewsTitle[] }>('GET', '/api/news?titles=true')).titles ?? []
}
