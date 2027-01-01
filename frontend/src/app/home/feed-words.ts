import { plainSnippet } from '@/app/board/post-format'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import type { FeedPost } from '@/contracts/model'

export const TEXT_MOST = 280

export function quoteOf(post: FeedPost): string | null {
  const quoted = post.kind === 'reply' ? plainSnippet(post.reply?.text ?? '', 120).replace(/\s+/g, ' ').trim() : ''
  return quoted && quoted !== post.subject.replace(/\s+/g, ' ').trim() ? quoted : null
}

export function allowsPost(filters: BoardFilters, post: FeedPost): boolean {
  return allows(filters, `${post.subject} ${plainSnippet(post.text, TEXT_MOST)} ${quoteOf(post) ?? ''}`)
}
