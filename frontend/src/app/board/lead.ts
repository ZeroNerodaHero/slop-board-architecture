import { rowOf } from '@/app/board/attach-order'
import type { PostFile, PostImage } from '@/contracts/model'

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
