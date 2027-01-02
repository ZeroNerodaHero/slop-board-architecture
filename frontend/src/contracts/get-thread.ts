import type { Board, Post, Thread } from '@/contracts/model'
import { request, type RequestOptions } from '@/infra/api'
import { linkEmbedOf, postLinksOf } from '@/infra/link-embed'

export interface GetThreadResponse {
  board: Board
  thread: Thread
}

export interface MineResponse {
  postIds: number[]
  hidesCards?: boolean
}

function withCards(post: Post): Post {
  if (!post.card && !post.still && !post.links) return post
  return { ...post, card: linkEmbedOf(post.card), still: linkEmbedOf(post.still), ...(post.links && { links: postLinksOf(post.links) }) }
}

function threadPath(board: string, slug: string): string {
  return `/api/boards/${encodeURIComponent(board)}/threads/${encodeURIComponent(slug)}`
}

export async function getThread(board: string, slug: string, after: number, seen = after, options?: RequestOptions): Promise<GetThreadResponse> {
  const page = await request<GetThreadResponse>('GET', `${threadPath(board, slug)}?after=${after}${seen > after ? `&seen=${seen}` : ''}`, undefined, options)
  return { ...page, thread: { ...page.thread, posts: page.thread.posts.map(withCards) } }
}

export function getMine(board: string, slug: string, options?: RequestOptions): Promise<MineResponse> {
  return request<MineResponse>('GET', `${threadPath(board, slug)}/mine`, undefined, options)
}

export function hidePostCard(board: string, slug: string, postId: number): Promise<null> {
  return request<null>('POST', `${threadPath(board, slug)}/posts/${postId}/card/hide`)
}

export function hidePostLink(board: string, slug: string, postId: number, url: string): Promise<null> {
  return request<null>('POST', `${threadPath(board, slug)}/posts/${postId}/links/hide`, { url })
}

export function viewThread(board: string, slug: string): Promise<null> {
  return request<null>('POST', `${threadPath(board, slug)}/views`)
}
