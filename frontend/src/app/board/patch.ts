import type { InfiniteData } from '@tanstack/react-query'

import { postLead } from '@/app/board/lead'
import type { GetBoardsResponse } from '@/contracts/get-boards'
import type { GetFeedResponse } from '@/contracts/get-feed'
import type { GetThreadResponse } from '@/contracts/get-thread'
import type { BoardThreadState, FeedPost, LastReply, Post, SiteTotals, Thread, ThreadCard } from '@/contracts/model'

export type ThreadPages = InfiniteData<GetThreadResponse, number>

const EXCERPT_CHARS = 140
const LAST_REPLIES = 3
const NO_CHANGE: SiteTotals = { threads: 0, posts: 0, images: 0, archived: 0 }

function byId(a: Post, b: Post): number {
  return a.id - b.id
}

function withPosts(page: GetThreadResponse, posts: Post[]): GetThreadResponse {
  return { ...page, thread: { ...page.thread, posts } }
}

export function tailOpen(data: ThreadPages | undefined): data is ThreadPages {
  const last = data?.pages.at(-1)
  return !!last && !last.thread.hasMoreAfter
}

export function appendPosts(data: ThreadPages | undefined, posts: readonly Post[]): ThreadPages | undefined {
  if (!tailOpen(data)) return data
  const seen = new Set(data.pages.flatMap((page) => page.thread.posts.map((post) => post.id)))
  const fresh = [...new Map(posts.filter((post) => !seen.has(post.id)).map((post) => [post.id, post])).values()]
  if (fresh.length === 0) return data
  const last = data.pages.at(-1)!
  return { ...data, pages: [...data.pages.slice(0, -1), withPosts(last, [...last.thread.posts, ...fresh].sort(byId))] }
}

export function framedSince(posts: readonly Post[], arrivals: ReadonlyMap<number, number>, since: number): Post[] {
  return posts.filter((post) => (arrivals.get(post.id) ?? -1) >= since)
}

export function keepHeld(page: GetThreadResponse, held: readonly Post[], after: number): GetThreadResponse {
  if (page.thread.hasMoreAfter) return page
  const tail = page.thread.posts.at(-1)?.id ?? after
  const newer = [...new Map(held.filter((post) => post.id > tail).map((post) => [post.id, post])).values()]
  return newer.length === 0 ? page : withPosts(page, [...page.thread.posts, ...newer.sort(byId)])
}

export function markThread(data: ThreadPages | undefined, state: Partial<Pick<Thread, 'archived' | 'closed'>>): ThreadPages | undefined {
  return data && { ...data, pages: data.pages.map((page) => ({ ...page, thread: { ...page.thread, ...state } })) }
}

export function dropPost(data: ThreadPages | undefined, postId: number): ThreadPages | undefined {
  return data && { ...data, pages: data.pages.map((page) => withPosts(page, page.thread.posts.filter((post) => post.id !== postId))) }
}

export function findPost(data: ThreadPages | undefined, postId: number): Post | undefined {
  return data?.pages.flatMap((page) => page.thread.posts).find((post) => post.id === postId)
}

export function prependFeed(data: GetFeedResponse | undefined, posts: readonly FeedPost[], max: number): GetFeedResponse | undefined {
  if (!data) return data
  const seen = new Set<number>()
  const merged = [...posts, ...data.posts].filter((post) => !seen.has(post.postId) && !!seen.add(post.postId))
  return { ...data, posts: merged.slice(0, max) }
}

export function dropFeedPost(data: GetFeedResponse | undefined, postId: number): GetFeedResponse | undefined {
  return data && { ...data, posts: data.posts.filter((post) => post.postId !== postId) }
}

function cardOrder(a: ThreadCard, b: ThreadCard): number {
  return Number(b.sticky) - Number(a.sticky) || Number(a.sunk) - Number(b.sunk) || b.bumpedAt - a.bumpedAt
}

function cardOf(post: FeedPost): ThreadCard {
  return {
    slug: post.slug,
    board: post.board,
    subject: post.subject,
    opNum: post.postId,
    createdAt: post.at,
    bumpedAt: post.at,
    replies: 0,
    images: post.images.length,
    views: 0,
    sticky: false,
    sunk: false,
    excerpt: [...post.text].slice(0, EXCERPT_CHARS).join(''),
    ...postLead(post),
    opText: post.text,
    opName: post.author?.name ?? null,
    last: []
  }
}

function lastOf(card: ThreadCard, post: FeedPost): LastReply[] | undefined {
  if (!card.last) return card.last
  const reply: LastReply = { no: post.postId, name: post.author?.name ?? null, at: post.at, text: post.text, thumb: post.images[0]?.src ?? null }
  return [...card.last.filter((item) => item.no !== post.postId), reply].slice(-LAST_REPLIES)
}

function placed(cards: ThreadCard[], card: ThreadCard): ThreadCard[] {
  return [...cards.filter((item) => item.slug !== card.slug), card].sort(cardOrder)
}

export function bumpCards(cards: ThreadCard[] | undefined, post: FeedPost): ThreadCard[] | undefined {
  if (!cards) return cards
  const card = cards.find((item) => item.slug === post.slug)
  if (post.kind === 'thread') return card ? cards : placed(cards, cardOf(post))
  if (!card) return cards
  if (post.closed) return cards.filter((item) => item !== card)
  return placed(cards, {
    ...card,
    replies: card.replies + 1,
    images: card.images + post.images.length,
    sunk: post.sunk,
    bumpedAt: card.sunk ? card.bumpedAt : post.at,
    last: lastOf(card, post)
  })
}

export function stateCards(cards: ThreadCard[] | undefined, state: BoardThreadState): ThreadCard[] | undefined {
  const card = cards?.find((item) => item.slug === state.slug)
  if (!cards || !card) return cards
  if (state.archived) return cards.filter((item) => item !== card)
  return placed(cards, { ...card, sticky: state.sticky, sunk: state.sunk })
}

export function unpostCards(cards: ThreadCard[] | undefined, slug: string, post: Post): ThreadCard[] | undefined {
  return cards?.map((card) =>
    card.slug === slug
      ? { ...card, replies: Math.max(0, card.replies - 1), images: Math.max(0, card.images - post.images.length), last: card.last?.filter((item) => item.no !== post.id) }
      : card
  )
}

function archivedCounts(card: ThreadCard): SiteTotals {
  return { threads: -1, posts: -(card.replies + 1), images: -card.images, archived: 1 }
}

export function pruneCards(cards: ThreadCard[], slots: number): { cards: ThreadCard[]; by: SiteTotals } {
  const over = cards.length - slots
  if (over <= 0) return { cards, by: NO_CHANGE }
  const pruned = new Set([...cards].sort(cardOrder).filter((card) => !card.sticky).slice(-over))
  if (pruned.size === 0) return { cards, by: NO_CHANGE }
  return { cards: cards.filter((card) => !pruned.has(card)), by: [...pruned].map(archivedCounts).reduce(plus) }
}

export function postCounts(post: FeedPost, card: ThreadCard | undefined): SiteTotals | null {
  const images = post.images.length
  if (post.kind === 'thread') return card ? NO_CHANGE : { threads: 1, posts: 1, images, archived: 0 }
  if (post.closed) return card ? archivedCounts(card) : null
  return { ...NO_CHANGE, posts: 1, images }
}

export function stateCounts(state: BoardThreadState, card: ThreadCard | undefined): SiteTotals {
  return state.archived && card ? archivedCounts(card) : NO_CHANGE
}

export function unpostCounts(post: Post, card: ThreadCard | undefined): SiteTotals {
  return card && !post.op ? { ...NO_CHANGE, posts: -1, images: -post.images.length } : NO_CHANGE
}

function plus<T extends SiteTotals>(from: T, by: SiteTotals): T {
  return {
    ...from,
    threads: from.threads + by.threads,
    posts: from.posts + by.posts,
    images: from.images + by.images,
    archived: from.archived + by.archived
  }
}

export function countBoards(data: GetBoardsResponse | undefined, slug: string, by: SiteTotals): GetBoardsResponse | undefined {
  if (!data || by === NO_CHANGE || !data.boards.some((board) => board.slug === slug)) return data
  return { boards: data.boards.map((board) => (board.slug === slug ? plus(board, by) : board)), totals: plus(data.totals, by) }
}
