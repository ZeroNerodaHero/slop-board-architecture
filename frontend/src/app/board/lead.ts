import type { PostFile, PostImage } from '@/contracts/model'

export interface Lead {
  thumb: string | null
  video: boolean
}

export function postLead(post: { images: readonly PostImage[]; file?: PostFile | null }): Lead {
  const image = post.images[0]
  if (image) return { thumb: image.src, video: false }
  if (post.file?.kind === 'video') return { thumb: post.file.poster ?? null, video: true }
  return { thumb: null, video: false }
}
