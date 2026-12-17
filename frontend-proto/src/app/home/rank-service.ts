import { boardStore } from '@/app/board/store'
import { BOARDS } from '@/contracts/model'

export interface RankedThread {
  board: string
  slug: string
  subject: string
  excerpt: string
  image: { src: string; w: number; h: number } | null
  replies: number
  views: number
  score: number
}

function viewsOf(slug: string): number {
  let hash = 0
  for (let i = 0; i < slug.length; i += 1) hash = (hash * 33 + slug.charCodeAt(i)) >>> 0
  return 80 + (hash % 4200)
}

function excerptOf(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function rankThreads(limit: number): RankedThread[] {
  const ranked: RankedThread[] = []
  for (const board of BOARDS) {
    const { active } = boardStore.threadsFor(board.slug)
    for (const card of active) {
      const thread = boardStore.thread(board.slug, card.slug)
      const text = thread?.posts[0]?.text ?? card.excerpt
      const views = viewsOf(card.slug)
      const replies = card.replies
      ranked.push({
        board: board.slug,
        slug: card.slug,
        subject: card.subject,
        excerpt: excerptOf(text),
        image: card.thumb ? { src: card.thumb, w: card.thumbW || 16, h: card.thumbH || 10 } : null,
        replies,
        views,
        score: views + replies
      })
    }
  }
  ranked.sort((a, b) => b.score - a.score || b.replies - a.replies || a.slug.localeCompare(b.slug))
  return ranked.slice(0, limit)
}
