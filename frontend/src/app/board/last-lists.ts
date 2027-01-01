import { boardKeys } from '@/app/board/keys'
import { lastPostAt } from '@/app/board/last-post'
import type { GetBoardsResponse } from '@/contracts/get-boards'
import type { GetFeedResponse, GetGalleryResponse, MediaTotals } from '@/contracts/get-feed'
import type { Board, FeedPost, PostFile, PostImage, ReplyPreview, ThreadCard } from '@/contracts/model'
import { allNumbers, allText, answered, cutText, everyRow, type Fields, isFields, lastCopy, numberOrNull, textOrNull, type Whole } from '@/infra/last-copy'
import { isRemoved } from '@/infra/removed-pictures'

const CARDS = 72
const PICTURES = 3
const CARD_TEXT = 1600
const POSTS = 40
const QUOTE = 160
const GALLERY_POSTS = 12
const GALLERY_PICTURES = 6

export type ThreadLists = Record<string, ThreadCard[]>

const isBoard = (row: Fields) => allText(row, 'slug', 'title') && allNumbers(row, 'hue', 'slots', 'threads', 'posts', 'images', 'archived')

export const boardsCopy = lastCopy<GetBoardsResponse>({
  name: 'boards',
  most: 16_000,
  now: () => answered(boardKeys.boards),
  slim: ({ boards, totals, at }) => ({
    totals,
    at,
    boards: boards.map(({ slug, title, hue, slots, threads, posts, images, archived, postMax, category }) => ({ slug, title, hue, slots, threads, posts, images, archived, postMax, category }))
  }),
  open(raw) {
    if (!isFields(raw) || !isFields(raw.totals)) return null
    const boards = everyRow<Board>(raw.boards, isBoard)
    return boards && { boards, totals: raw.totals as unknown as GetBoardsResponse['totals'], at: Number(raw.at) || 0 }
  },
  from: ([name]) => name === boardKeys.boards[0]
})

function faces(cards: readonly ThreadCard[]): ThreadCard[] {
  const newest = [...cards].sort((a, b) => b.createdAt - a.createdAt || b.opNum - a.opNum)
  const spoken = [...cards].sort((a, b) => lastPostAt(b) - lastPostAt(a))
  return [...newest.slice(0, 1), ...spoken.slice(0, 1), ...newest.filter((card) => card.thumb).slice(0, PICTURES)]
}

function slimCard(card: ThreadCard): ThreadCard {
  const { slug, board, subject, opNum, createdAt, bumpedAt, replies, images, views, sticky, sunk, excerpt, thumb, video, opText, opName } = card
  const text = opText === undefined ? undefined : cutText(opText, CARD_TEXT)
  return { slug, board, subject, opNum, createdAt, bumpedAt, replies, images, views, sticky, sunk, excerpt, thumb, ...(isRemoved(thumb) && { thumbRemoved: true }), video, opText: text, opName, lastPostAt: lastPostAt(card) }
}

export function pickCards(lists: ThreadLists, most: number): ThreadLists {
  const every = Object.values(lists).flat()
  const ranked = [...every].sort((a, b) => b.replies - a.replies || a.slug.localeCompare(b.slug))
  const kept = new Set([...new Set([...Object.values(lists).flatMap(faces), ...ranked])].slice(0, most))
  return Object.fromEntries(Object.entries(lists).map(([board, cards]) => [board, cards.filter((card) => kept.has(card)).map(slimCard)]))
}

const isCard = (row: Fields) =>
  allText(row, 'slug', 'board', 'subject', 'excerpt') &&
  allNumbers(row, 'opNum', 'createdAt', 'bumpedAt', 'replies', 'images', 'views', 'lastPostAt') &&
  [row.thumb, row.opName, row.opText].every(textOrNull)

function listsNow(): Whole<ThreadLists> | null {
  const listed = (answered<GetBoardsResponse>(boardKeys.boards)?.data ?? boardsCopy.read())?.boards ?? []
  const kept = threadsCopy.whole()
  const data: ThreadLists = {}
  let at = 0
  let oldest = Infinity
  for (const { slug } of listed) {
    const own = answered<ThreadCard[]>(boardKeys.threads(slug))
    const before = kept?.data[slug]
    if (own) at = Math.max(at, own.at)
    else if (before) oldest = kept.at
    const cards = own?.data ?? before
    if (cards) data[slug] = cards
  }
  return at > 0 ? { data, at: Math.min(at, oldest) } : null
}

export const threadsCopy = lastCopy<ThreadLists>({
  name: 'threads',
  most: 90_000,
  now: listsNow,
  slim: (lists, share) => pickCards(lists, Math.round(CARDS * share)),
  open(raw) {
    if (!isFields(raw)) return null
    const lists = Object.entries(raw).map(([board, cards]) => [board, everyRow<ThreadCard>(cards, isCard)] as const)
    return lists.every(([, cards]) => cards) ? (Object.fromEntries(lists) as ThreadLists) : null
  },
  from: ([name, , list]) => name === 'board' && list === 'threads'
})

export function patchLastCards(board: string, change: (cards: ThreadCard[]) => ThreadCard[] | undefined) {
  threadsCopy.patch((lists) => {
    const cards = lists[board]
    const next = cards && change(cards)
    return next && next !== cards ? { ...lists, [board]: next } : lists
  })
}

const slimFile = ({ kind, poster }: PostFile): PostFile => ({ kind, poster, name: '', size: 0, src: '', ...(isRemoved(poster) && { removed: true }) })
const slimImage = ({ id, src }: PostImage): PostImage => ({ id, src, ...(isRemoved(src) && { removed: true }) })
const slimReply = ({ id, text }: ReplyPreview): ReplyPreview => ({ id, text: cutText(text, QUOTE), images: 0, audio: false, file: false })

function slimPost({ postId, board, slug, subject, kind, text, images, audio, file, fileAt, reply, at, closed, sunk }: FeedPost, pictures = 1): FeedPost {
  return {
    postId,
    board,
    slug,
    subject,
    kind,
    text,
    images: images.slice(0, pictures).map(slimImage),
    audio: audio ? { src: '', durationMs: 0 } : null,
    file: file ? slimFile(file) : null,
    fileAt,
    reply: reply ? slimReply(reply) : null,
    at,
    closed,
    sunk
  }
}

const isPost = (row: Fields) =>
  allText(row, 'board', 'slug', 'subject', 'text', 'kind') &&
  allNumbers(row, 'postId', 'at') &&
  !!everyRow(row.images, (image) => allText(image, 'src')) &&
  (row.file === null || (isFields(row.file) && textOrNull(row.file.poster))) &&
  (row.reply === null || (isFields(row.reply) && allText(row.reply, 'text')))

export const feedCopy = lastCopy<GetFeedResponse>({
  name: 'feed',
  most: 36_000,
  now: () => answered(boardKeys.feed),
  slim: ({ posts }, share) => ({ posts: posts.slice(0, Math.round(POSTS * share)).map((post) => slimPost(post)) }),
  open(raw) {
    const posts = isFields(raw) && everyRow<FeedPost>(raw.posts, isPost)
    return posts ? { posts } : null
  },
  from: ([name, list, rest]) => name === 'board' && list === 'feed' && rest === undefined
})

const areTotals = (raw: unknown) => raw === null || (isFields(raw) && allNumbers(raw, 'images', 'videos', 'upTo') && numberOrNull(raw.bytes))

export const galleryCopy = lastCopy<GetGalleryResponse>({
  name: 'gallery',
  most: 16_000,
  now: () => answered(boardKeys.gallery),
  slim: ({ posts, media = null }, share) => ({ media, posts: posts.slice(0, Math.round(GALLERY_POSTS * share)).map((post) => slimPost(post, GALLERY_PICTURES)) }),
  open(raw) {
    const posts = isFields(raw) && areTotals(raw.media) && everyRow<FeedPost>(raw.posts, isPost)
    return posts ? { posts, media: raw.media as MediaTotals | null } : null
  },
  from: ([name, list, rest]) => name === 'board' && list === 'feed' && rest === 'pictures'
})
