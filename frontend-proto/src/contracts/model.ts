export interface Board {
  slug: string
  title: string
  line: string
  slots: number
  bump: number
  chars: number
  sinkOnly: boolean
  hue: number
}

export const BOARDS: Board[] = [
  { slug: 'meta', title: 'meta', line: 'ideas bugs and feedback', slots: 300, bump: 1000, chars: 4000, sinkOnly: true, hue: 217 },
  { slug: 'random', title: 'random', line: 'anything else sfw', slots: 150, bump: 500, chars: 2000, sinkOnly: false, hue: 28 },
  { slug: 'tech', title: 'tech', line: 'computers and code', slots: 150, bump: 400, chars: 2000, sinkOnly: false, hue: 142 },
  { slug: 'games', title: 'games', line: 'games of any kind', slots: 150, bump: 400, chars: 2000, sinkOnly: false, hue: 270 },
  { slug: 'auto', title: 'auto', line: 'cars bikes and builds', slots: 120, bump: 400, chars: 2000, sinkOnly: false, hue: 45 },
  { slug: 'anime', title: 'anime', line: 'anime and manga', slots: 150, bump: 400, chars: 2000, sinkOnly: false, hue: 330 },
  { slug: 'music', title: 'music', line: 'listening and making', slots: 120, bump: 300, chars: 2000, sinkOnly: false, hue: 200 },
  { slug: 'soc', title: 'soc', line: 'hang out keep it sfw', slots: 100, bump: 300, chars: 1500, sinkOnly: false, hue: 152 }
]

export function boardOf(slug: string): Board | undefined {
  return BOARDS.find((board) => board.slug === slug)
}

export interface PostImage {
  src: string
  alt: string
}

export interface Post {
  id: number
  threadId: string
  board: string
  anon: string
  trip: string | null
  text: string
  image: PostImage | null
  at: number
  you: boolean
}

export interface Thread {
  id: string
  board: string
  slug: string
  subject: string
  createdAt: number
  bumpedAt: number
  archived: boolean
  closed: boolean
  sunk: boolean
  continuesFrom: string | null
  continuedIn: string | null
  posts: Post[]
}

export interface ThreadCard {
  id: string
  board: string
  slug: string
  subject: string
  bumpedAt: number
  createdAt: number
  replies: number
  images: number
  archived: boolean
  closed: boolean
  sunk: boolean
  continuesFrom: string | null
  continuedIn: string | null
  excerpt: string
  thumb: string | null
}

export interface FeedItem {
  postId: number
  threadId: string
  board: string
  slug: string
  subject: string
  text: string
  at: number
  anon: string
}

export interface NewsItem {
  id: string
  title: string
  text: string
  at: number
  href: string
}

export interface AnonRequest {
  id: string
  board: string
  threadSlug: string
  postId: number
  fromAnon: string
  text: string
  at: number
  incoming: boolean
  status: 'pending' | 'ignored' | 'anon' | 'reveal' | 'sent'
  chatId: string | null
}

export interface AnonMessage {
  id: string
  from: 'you' | 'them'
  text: string
  at: number
}

export interface AnonChat {
  id: string
  themAnon: string
  youRevealed: boolean
  themRevealed: boolean
  themName: string | null
  messages: AnonMessage[]
}

export interface DiaryEntry {
  id: string
  name: string
  text: string
  at: number
  fadeDays: number
  pinned: boolean
}

export interface Note {
  id: string
  text: string
  at: number
  href: string
  read: boolean
}

export interface DmMessage {
  id: string
  from: 'you' | 'them'
  text: string
  at: number
}

export interface DmThread {
  name: string
  verified: boolean
  erased: boolean
  messages: DmMessage[]
}

export interface Filter {
  keyword: string
  hidden: string[]
}

export interface LocalLine {
  id: string
  from: string
  text: string
  at: number
}

export interface CreateThreadBody {
  board: string
  subject: string
  text: string
  image: PostImage | null
  trip: string | null
  continues: string | null
}

export interface CreateReplyBody {
  board: string
  slug: string
  text: string
  image: PostImage | null
  trip: string | null
}

export interface CreateAnonRequestBody {
  board: string
  threadSlug: string
  postId: number
  toAnon: string
  text: string
}

export interface CreateDiaryBody {
  name: string
  text: string
}

export interface SendDmBody {
  name: string
  text: string
}

export interface SendAnonBody {
  id: string
  text: string
}

export function cardOf(thread: Thread): ThreadCard {
  const op = thread.posts[0]
  const thumb = thread.posts.find((post) => post.image)?.image?.src ?? null
  return {
    id: thread.id,
    board: thread.board,
    slug: thread.slug,
    subject: thread.subject,
    bumpedAt: thread.bumpedAt,
    createdAt: thread.createdAt,
    replies: Math.max(0, thread.posts.length - 1),
    images: thread.posts.filter((post) => post.image).length,
    archived: thread.archived,
    closed: thread.closed,
    sunk: thread.sunk,
    continuesFrom: thread.continuesFrom,
    continuedIn: thread.continuedIn,
    excerpt: (op?.text ?? '').slice(0, 160),
    thumb
  }
}

export function feedOf(thread: Thread, post: Post): FeedItem {
  return {
    postId: post.id,
    threadId: thread.id,
    board: thread.board,
    slug: thread.slug,
    subject: thread.subject,
    text: post.text,
    at: post.at,
    anon: post.anon
  }
}
