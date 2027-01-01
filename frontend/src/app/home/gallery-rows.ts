import { postPictures } from '@/app/board/lead'
import type { FeedPost } from '@/contracts/model'

export interface GalleryItem {
  key: string
  post: FeedPost
  src: string | null
  video: boolean
}

const hasMedia = (post: FeedPost): boolean => post.images.length > 0 || post.file?.kind === 'video'

export function galleryPosts(listed: readonly FeedPost[], feed: readonly FeedPost[]): FeedPost[] {
  const known = listed.reduce((newest, post) => Math.max(newest, post.postId), 0)
  return [...feed.filter((post) => post.postId > known && hasMedia(post)), ...listed].sort((a, b) => b.postId - a.postId)
}

export function galleryItems(posts: readonly FeedPost[], gone: (src: string) => boolean): GalleryItem[] {
  return posts.flatMap((post) => {
    const shown = postPictures(post)
      .filter(({ src }) => !gone(src))
      .map((picture) => ({ key: `${post.postId} ${picture.src}`, post, ...picture }))
    const bare = post.file?.kind === 'video' && !post.file.poster
    return bare ? [...shown, { key: `${post.postId}`, post, src: null, video: true }] : shown
  })
}
