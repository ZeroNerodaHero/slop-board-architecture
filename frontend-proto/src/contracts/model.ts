import type { GroupBadge } from '@/infra/api'

export interface Board {
  slug: string
  title: string
  hue: number
}

export const BOARDS: Board[] = [
  { slug: 'meta', title: 'meta', hue: 217 },
  { slug: 'random', title: 'random', hue: 28 },
  { slug: 'tech', title: 'tech', hue: 142 },
  { slug: 'games', title: 'games', hue: 270 },
  { slug: 'auto', title: 'auto', hue: 45 },
  { slug: 'anime', title: 'anime', hue: 330 },
  { slug: 'music', title: 'music', hue: 200 },
  { slug: 'soc', title: 'soc', hue: 152 }
]

export interface PostImage {
  src: string
  alt: string
  w: number
  h: number
}

export interface PostVoice {
  src: string
  durationMs: number
  peaks?: number[]
}

export interface PostAccount {
  name: string
  avatar: number | null
  oauth: boolean
  groups: GroupBadge[]
}

export interface Post {
  id: number
  board: string
  slug: string
  anon: string | null
  account: PostAccount | null
  text: string
  images: PostImage[]
  voice: PostVoice | null
  replyTo: number | null
  at: number
}

export interface ThreadLink {
  board: string
  slug: string
  subject: string
}

export interface Thread {
  id: string
  board: string
  slug: string
  subject: string
  bumpedAt: number
  createdAt: number
  archived: boolean
  closed: boolean
  sunk: boolean
  sticky: boolean
  continuesFrom: ThreadLink | null
  continuedIn: ThreadLink[]
  posts: Post[]
}

export interface FeedItem {
  postId: number
  board: string
  slug: string
  subject: string
  kind: 'thread' | 'reply'
  text: string
  quote: string | null
  image: PostImage | null
  replies: number
  images: number
  at: number
}

export interface ThreadCard {
  slug: string
  board: string
  subject: string
  bumpedAt: number
  replies: number
  images: number
  archived: boolean
  closed: boolean
  sunk: boolean
  excerpt: string
  thumb: string | null
  thumbW?: number
  thumbH?: number
}
