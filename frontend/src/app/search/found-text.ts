import { flatPost, plainSnippet } from '@/app/board/post-format'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import type { FoundThread } from '@/infra/site-search'

const TEXT = 300

export function textOf({ line, text }: Pick<FoundThread, 'line' | 'text'>): string {
  return typeof line === 'string'
    ? flatPost(line)
    : plainSnippet(text ?? '', TEXT)
        .replace(/\s+/g, ' ')
        .trim()
}

export const allowed = (post: Pick<FoundThread, 'subject' | 'line' | 'text' | 'excerpt'>, filters: BoardFilters) =>
  allows(filters, `${post.subject} ${textOf(post)} ${plainSnippet(post.excerpt ?? '', 140)}`)
