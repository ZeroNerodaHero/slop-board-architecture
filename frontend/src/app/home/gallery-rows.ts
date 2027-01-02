import { hasMedia, newestPost } from '@/app/board/gallery-pages'
import { postPictures } from '@/app/board/lead'
import type { FeedPost } from '@/contracts/model'

export interface GalleryItem {
  key: string
  post: FeedPost
  src: string | null
  video: boolean
}

export function galleryPosts(listed: readonly FeedPost[], live: readonly FeedPost[], feed: readonly FeedPost[]): FeedPost[] {
  const known = newestPost(listed)
  const newer = new Map([...live, ...feed].filter((post) => post.postId > known && hasMedia(post)).map((post) => [post.postId, post]))
  return [...newer.values(), ...listed].sort((a, b) => b.postId - a.postId)
}

export function galleryItems(posts: readonly FeedPost[], gone: (src: string) => boolean): GalleryItem[] {
  return posts.flatMap((post) => {
    const shown = postPictures(post)
      .filter(({ src, cover }) => !cover && !gone(src))
      .map(({ src, video }) => ({ key: `${post.postId} ${src}`, post, src, video }))
    const bare = post.file?.kind === 'video' && !post.file.poster
    return bare ? [...shown, { key: `${post.postId}`, post, src: null, video: true }] : shown
  })
}
