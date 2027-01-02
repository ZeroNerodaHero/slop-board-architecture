import { rowOf } from '@/app/board/attach-order'
import type { Board, PostFile, PostImage, Thread } from '@/contracts/model'

export interface Lead {
  thumb: string | null
  video: boolean
  thumbCover?: string
}

export interface PostPicture {
  src: string
  video: boolean
  cover?: string
}

interface Attached {
  images: readonly PostImage[]
  file?: PostFile | null
  fileAt?: number | null
}

export function postPictures(post: Attached): PostPicture[] {
  return rowOf(post).flatMap((entry) => {
    if (entry.kind === 'image') return { src: entry.image.src, video: false, ...(entry.image.cover && { cover: entry.image.cover }) }
    return entry.kind === 'file' && entry.file.kind === 'video' && entry.file.poster ? { src: entry.file.poster, video: true, ...(entry.file.cover && { cover: entry.file.cover }) } : []
  })
}

export function postLead(post: Attached): Lead {
  const [first] = postPictures(post)
  return first ? { thumb: first.src, video: first.video, ...(first.cover && { thumbCover: first.cover }) } : { thumb: null, video: post.file?.kind === 'video' }
}

export function openedThread(board: Pick<Board, 'slug' | 'hue'>, slug: string, { subject, archived, posts }: Thread) {
  const first = posts[0]?.op ? posts[0] : null
  return { board: board.slug, slug, hue: board.hue, subject, archived, first: first && { text: first.text, no: first.id, ...postLead(first) } }
}
