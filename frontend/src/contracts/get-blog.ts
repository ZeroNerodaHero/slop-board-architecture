import { request } from '@/infra/api'

export interface BlogPost {
  slug: string
  title: string
  excerpt: string
  url: string
  publishedAt: number | null
}

export interface GetBlogResponse {
  posts: BlogPost[]
}

export function getBlog(): Promise<GetBlogResponse> {
  return request<GetBlogResponse>('GET', '/api/blog')
}
