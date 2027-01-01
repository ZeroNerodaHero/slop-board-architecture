import { type PostPicture, postPictures } from '@/app/board/lead'
import type { MediaTotals } from '@/contracts/get-feed'
import type { FeedPost } from '@/contracts/model'
import { compactCount, counted } from '@/utils/count'

export const GALLERY_MOST = 6
export const TILE_REM = 2.125
export const TILE_GAP = 4
export const WORDS_GAP = 12

const WHOLE_MOST = 9999
const UNITS = ['KB', 'MB', 'GB', 'TB']

export interface GalleryItem {
  key: string
  post: FeedPost
  src: string | null
  video: boolean
  pictures: PostPicture[]
}

const hasMedia = (post: FeedPost): boolean => post.images.length > 0 || post.file?.kind === 'video'

export function galleryPosts(listed: readonly FeedPost[], feed: readonly FeedPost[], upTo: number): FeedPost[] {
  const known = listed.reduce((newest, post) => Math.max(newest, post.postId), upTo)
  return [...feed.filter((post) => post.postId > known && hasMedia(post)), ...listed].sort((a, b) => b.postId - a.postId)
}

export function galleryItems(posts: readonly FeedPost[], gone: (src: string) => boolean): GalleryItem[] {
  return posts.flatMap((post) => {
    const pictures = postPictures(post).filter(({ src }) => !gone(src))
    const shown = pictures.map((picture) => ({ key: picture.src, post, ...picture, pictures: [picture, ...pictures.filter((one) => one !== picture)] }))
    const bare = post.file?.kind === 'video' && !post.file.poster
    return bare ? [...shown, { key: `${post.postId}`, post, src: null, video: true, pictures }] : shown
  })
}

export function totalsNow(totals: MediaTotals | null | undefined, posts: readonly FeedPost[]): MediaTotals | null {
  if (!totals) return null
  const fresh = posts.filter((post) => post.postId > totals.upTo)
  const films = fresh.flatMap((post) => (post.file?.kind === 'video' ? [post.file] : []))
  return {
    ...totals,
    images: fresh.reduce((sum, post) => sum + post.images.length, totals.images),
    videos: totals.videos + films.length,
    bytes: totals.bytes === null ? null : films.reduce((sum, film) => sum + film.size, totals.bytes)
  }
}

export function sizeWords(bytes: number): string {
  let size = bytes / 1024
  let at = 0
  while (size >= 999.5 && at < UNITS.length - 1) {
    size /= 1024
    at += 1
  }
  return `${size < 9.95 && at > 0 ? size.toFixed(1) : Math.max(1, Math.round(size))} ${UNITS[at]}`
}

function countWords(n: number, one: string, many: string): [string, string] {
  return n > WHOLE_MOST ? [compactCount(n), many] : [`${n}`, counted(n, one, many).slice(`${n} `.length)]
}

export function totalsWords(totals: MediaTotals | null): [string, string][] {
  if (!totals) return []
  const { images, videos, bytes } = totals
  return [
    ...(images > 0 ? [countWords(images, 'image', 'images')] : []),
    ...(videos > 0 ? [countWords(videos, 'video', 'videos')] : []),
    ...(bytes !== null && images + videos > 0 ? [[sizeWords(bytes), ''] as [string, string]] : [])
  ]
}

export function galleryFit(room: number, words: number, tile: number): number {
  const left = words > 0 ? room - words - WORDS_GAP : room
  return Math.max(0, Math.min(GALLERY_MOST, Math.floor((left + TILE_GAP) / (tile + TILE_GAP))))
}
