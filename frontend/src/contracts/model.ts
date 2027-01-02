import type { GroupBadge } from '@/infra/api'
import type { LinkEmbed, PostLink } from '@/infra/link-embed'

export const SEND_TIMEOUT_MS = 30_000

export interface Board {
  slug: string
  title: string
  hue: number
  slots: number
  threads: number
  posts: number
  images: number
  archived: number
  postMax?: number
  category?: string
}

export type SiteTotals = Pick<Board, 'threads' | 'posts' | 'images' | 'archived'>

export interface BoardCounts extends SiteTotals {
  board: string
  at: number
}

export interface PostImage {
  id: string
  src: string
  aspect?: number
  removed?: boolean
  cover?: string
}

export interface PostAudio {
  src: string
  durationMs: number
  peaks?: number[]
}

export interface PostFile {
  kind: 'pdf' | 'text' | 'video'
  name: string
  size: number
  src: string
  videoId?: string
  pages?: number
  poster?: string
  posterId?: string
  w?: number
  h?: number
  durationMs?: number
  removed?: boolean
  cover?: string
}

export interface Author {
  name: string
  avatar: number | null
  verified: boolean
  oauth_verified: boolean
  has_page?: boolean
  groups: GroupBadge[]
}

export interface ReplyPreview {
  id: number
  text: string
  images: number
  audio: boolean
  file: boolean
  author?: Author
}

export interface Post {
  id: number
  text: string
  at: number
  op: boolean
  images: PostImage[]
  audio: PostAudio | null
  file: PostFile | null
  fileAt?: number | null
  reply: ReplyPreview | null
  author?: Author
  card?: LinkEmbed | null
  still?: LinkEmbed | null
  links?: PostLink[]
}

export interface Thread {
  subject: string
  archived: boolean
  closed: boolean
  posts: Post[]
  hasMoreAfter: boolean
  replies: number
  images: number
  views?: number
  lastPostAt?: number
}

export interface ThreadCard {
  slug: string
  board: string
  subject: string
  opNum: number
  createdAt: number
  bumpedAt: number
  replies: number
  images: number
  views: number
  sticky: boolean
  sunk: boolean
  excerpt: string
  thumb: string | null
  thumbAspect?: number
  thumbRemoved?: boolean
  thumbCover?: string
  video?: boolean
  closed?: boolean
  opText?: string
  cut?: boolean
  opName?: string | null
  last?: LastReply[]
  lastPostAt?: number
}

export interface LastReply {
  no: number
  name: string | null
  at: number
  text: string
  thumb: string | null
  thumbRemoved?: boolean
  thumbCover?: string
  video?: boolean
}

export interface FeedPost {
  postId: number
  board: string
  slug: string
  subject: string
  kind: 'thread' | 'reply'
  text: string
  images: PostImage[]
  audio?: PostAudio | null
  file?: PostFile | null
  fileAt?: number | null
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
  order?: string[]
  replyTo?: number
  asAccount?: boolean
  asName?: string
  turnstileToken?: string
}

export interface BoardPostEvent {
  board: string
  slug: string
  post: Post
  closed: boolean
}

export interface BoardPostRemoved {
  board: string
  slug: string
  postId: number
  images?: number
  last?: LastReply[]
}

export type CardPart = 'card' | 'still' | 'link'

export interface BoardPostCard {
  board: string
  slug: string
  postId: number
  part: CardPart
  at?: number | null
  url?: string | null
  card: unknown
}

export interface BoardThreadState {
  board: string
  slug: string
  archived: boolean
  closed: boolean
  sunk: boolean
  sticky: boolean
}
