import { rowOf } from '@/app/board/attach-order'
import type { Board, PostFile, PostImage, Thread } from '@/contracts/model'

export interface Lead {
  thumb: string | null
  video: boolean
}

export function postLead(post: { images: readonly PostImage[]; file?: PostFile | null; fileAt?: number | null }): Lead {
  for (const entry of rowOf(post)) {
    if (entry.kind === 'image') return { thumb: entry.image.src, video: false }
    if (entry.kind === 'file' && entry.file.kind === 'video' && entry.file.poster) return { thumb: entry.file.poster, video: true }
  }
  return { thumb: null, video: post.file?.kind === 'video' }
}

export function openedThread(board: Pick<Board, 'slug' | 'hue'>, slug: string, { subject, archived, posts }: Thread) {
  const first = posts[0]?.op ? posts[0] : null
  return { board: board.slug, slug, hue: board.hue, subject, archived, first: first && { text: first.text, no: first.id, ...postLead(first) } }
}
