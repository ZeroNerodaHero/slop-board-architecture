import type { GroupBadge } from '@/infra/api'

export interface Board {
  slug: string
  title: string
  hue: number
  threads: number
  posts: number
  images: number
  archived: number
}

export interface SiteTotals {
  threads: number
  posts: number
  images: number
  archived: number
}

export interface PostImage {
  id: string
  src: string
  alt: string
  aspect?: number
}

export interface PostAudio {
  id: string
  src: string
  durationMs: number
  peaks?: number[]
}

export interface PostFile {
  id: string
  kind: 'pdf' | 'text' | 'video'
  mime: string
  name: string
  size: number
  src: string
  pages?: number
  poster?: string
  w?: number
  h?: number
  durationMs?: number
}

export interface Author {
  name: string
  avatar: number | null
  oauth_verified: boolean
  groups: GroupBadge[]
}

export interface ReplyPreview {
  id: number
  anon: string
  text: string
  images: number
  audio: boolean
  file: boolean
  author?: Author
}

export interface Post {
  id: number
  anon: string
  text: string
  at: number
  op: boolean
  images: PostImage[]
  audio: PostAudio | null
  file: PostFile | null
  replyTo: number | null
  reply: ReplyPreview | null
  author?: Author
}

export interface ThreadLink {
  board: string
  slug: string
  subject: string
}

export interface Thread {
  id: string
  slug: string
  subject: string
  bumpedAt: number
  createdAt: number
  archived: boolean
  closed: boolean
  sunk: boolean
  sticky: boolean
  replies: number
  images: number
  continuesFrom: ThreadLink | null
  continuedIn: ThreadLink[]
  op: Post | null
  posts: Post[]
  hasMoreBefore: boolean
  hasMoreAfter: boolean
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
  sticky: boolean
  excerpt: string
  thumb: string | null
}

export interface FeedPost {
  postId: number
  board: string
  slug: string
  subject: string
  kind: 'thread' | 'reply'
  text: string
  images: PostImage[]
  audio: PostAudio | null
  file: PostFile | null
  replyTo: number | null
  reply: ReplyPreview | null
  at: number
  closed: boolean
  sunk: boolean
  author?: Author
}

export interface WriteBody {
  subject?: string
  text: string
  imageIds: string[]
  audioId?: string
  fileId?: string
  replyTo?: number
  asAccount?: boolean
  continues?: string
  turnstileToken?: string
}

export interface BoardPostEvent {
  board: string
  slug: string
  post: Post
  closed: boolean
  sunk: boolean
}

export interface BoardPostRemoved {
  board: string
  slug: string
  postId: number
}

export interface BoardThreadState {
  board: string
  slug: string
  archived: boolean
  closed: boolean
  sunk: boolean
  sticky: boolean
}
