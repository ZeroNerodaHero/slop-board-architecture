import type { InfiniteData } from '@tanstack/react-query'

import { postLead } from '@/app/board/lead'
import type { GetFeedResponse } from '@/contracts/get-feed'
import type { GetThreadResponse } from '@/contracts/get-thread'
import type { BoardPostRemoved, BoardThreadState, FeedPost, LastReply, Post, Thread, ThreadCard } from '@/contracts/model'

export type ThreadPages = InfiniteData<GetThreadResponse, number>

const EXCERPT_CHARS = 140
const LAST_REPLIES = 3
const FEED_CHARS = 280

function byId(a: Post, b: Post): number {
  return a.id - b.id
}

function weigh(posts: readonly Post[]): { replies: number; images: number } {
  return { replies: posts.filter((post) => !post.op).length, images: posts.reduce((sum, post) => sum + post.images.length, 0) }
}

function shift(page: GetThreadResponse, by: { replies: number; images: number }): GetThreadResponse {
  const { thread } = page
  return { ...page, thread: { ...thread, replies: Math.max(0, thread.replies + by.replies), images: Math.max(0, thread.images + by.images) } }
}

function withPosts(page: GetThreadResponse, posts: Post[]): GetThreadResponse {
  const was = weigh(page.thread.posts)
  const now = weigh(posts)
  const { thread } = shift(page, { replies: now.replies - was.replies, images: now.images - was.images })
  return { ...page, thread: { ...thread, posts } }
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
  const post = findPost(data, postId)
  if (!data || !post) return data
  const held = weigh([post])
  const without = (page: GetThreadResponse) => ({ ...page, thread: { ...page.thread, posts: page.thread.posts.filter((item) => item.id !== postId) } })
  return { ...data, pages: data.pages.map((page) => shift(without(page), { replies: -held.replies, images: -held.images })) }
}

export function putCard(data: ThreadPages | undefined, postId: number, put: (post: Post) => Post): ThreadPages | undefined {
  if (!data || !findPost(data, postId)) return data
  const patched = (page: GetThreadResponse) => ({ ...page, thread: { ...page.thread, posts: page.thread.posts.map((post) => (post.id === postId ? put(post) : post)) } })
  return { ...data, pages: data.pages.map((page) => (page.thread.posts.some((post) => post.id === postId) ? patched(page) : page)) }
}

export function cardsChanged(was: readonly Post[], now: readonly Post[]): boolean {
  if (was === now) return false
  const before = new Map(was.map((post) => [post.id, !!post.card]))
  return now.some((post) => before.has(post.id) && before.get(post.id) !== !!post.card)
}

export function withoutPosts(page: GetThreadResponse, gone: { has: (postId: number) => boolean }): GetThreadResponse {
  const left = page.thread.posts.filter((post) => !gone.has(post.id))
  return left.length === page.thread.posts.length ? page : withPosts(page, left)
}

function withLastAt(page: GetThreadResponse, lastPostAt: number | undefined): GetThreadResponse {
  return { ...page, thread: { ...page.thread, lastPostAt } }
}

export function countUnloaded(data: ThreadPages | undefined, post: Post): ThreadPages | undefined {
  const last = data?.pages.at(-1)?.thread
  if (!data || !last?.hasMoreAfter || last.lastPostAt === undefined || post.at <= last.lastPostAt) return data
  return { ...data, pages: data.pages.map((page) => withLastAt(shift(page, weigh([post])), post.at)) }
}

export function findPost(data: ThreadPages | undefined, postId: number): Post | undefined {
  return data?.pages.flatMap((page) => page.thread.posts).find((post) => post.id === postId)
}

export function prependFeed(data: GetFeedResponse | undefined, posts: readonly FeedPost[], max: number): GetFeedResponse | undefined {
  if (!data) return data
  const seen = new Set<number>()
  const merged = [...posts, ...data.posts].filter((post) => !seen.has(post.postId) && !!seen.add(post.postId))
  return { ...data, posts: merged.sort((a, b) => b.postId - a.postId).slice(0, max) }
}

export function feedPostOf(post: Post, at: Pick<FeedPost, 'board' | 'slug' | 'subject'>, state: Pick<FeedPost, 'closed' | 'sunk'>): FeedPost {
  const { id, text, op, ...rest } = post
  return { ...rest, ...at, ...state, postId: id, kind: op ? 'thread' : 'reply', text: [...text].slice(0, FEED_CHARS).join('') }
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
    ...([...post.text].length >= FEED_CHARS && { cut: true }),
    opName: post.author?.name ?? null,
    last: []
  }
}

export function newestCard(cards: readonly ThreadCard[]): number {
  return cards.reduce((newest, card) => Math.max(newest, card.opNum || 0, ...(card.last ?? []).map((item) => item.no)), 0)
}

function lastOf(card: ThreadCard, post: FeedPost): LastReply[] | undefined {
  if (!card.last) return card.last
  const reply: LastReply = { no: post.postId, name: post.author?.name ?? null, at: post.at, text: post.text, ...postLead(post) }
  return [...card.last.filter((item) => item.no !== post.postId), reply].slice(-LAST_REPLIES)
}

function counted(card: ThreadCard, postId: number): boolean {
  const last = card.last ?? []
  return last.some((item) => item.no === postId) || (last.length === LAST_REPLIES && postId < last[0]!.no)
}

export function lacksCard(cards: readonly ThreadCard[], post: FeedPost): boolean {
  return post.kind === 'reply' && !post.closed && !cards.some((card) => card.slug === post.slug)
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
  if (counted(card, post.postId)) return cards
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

export interface Removal {
  frame: BoardPostRemoved
  images: number
}

type Removals = ReadonlyMap<number, Removal>

function lastLeft(held: LastReply[] | undefined, sent: readonly LastReply[], removals: Removals): LastReply[] | undefined {
  const newest = sent.at(-1)?.no ?? 0
  return held && [...sent, ...held.filter((item) => item.no > newest)].filter((item) => !removals.has(item.no)).slice(-LAST_REPLIES)
}

function unpost(card: ThreadCard, { frame, images }: Removal, removals: Removals): ThreadCard {
  return { ...card, replies: Math.max(0, card.replies - 1), images: Math.max(0, card.images - images), last: lastLeft(card.last, frame.last ?? [], removals) }
}

export function unpostCards(cards: ThreadCard[] | undefined, postId: number, removals: Removals): ThreadCard[] | undefined {
  const removal = removals.get(postId)
  if (!removal || !cards?.some((card) => card.slug === removal.frame.slug)) return cards
  return cards.map((card) => (card.slug === removal.frame.slug ? unpost(card, removal, removals) : card))
}

export function leaveRemoved(cards: ThreadCard[], removals: Removals): ThreadCard[] {
  return cards.map((card) => (card.last ?? []).flatMap((item) => removals.get(item.no) ?? []).reduce((now, removal) => unpost(now, removal, removals), card))
}

export function unpostThread(data: ThreadPages | undefined, { frame, images }: Removal): ThreadPages | undefined {
  if (findPost(data, frame.postId)) return dropPost(data, frame.postId)
  const last = data?.pages.at(-1)?.thread
  if (!data || !last?.hasMoreAfter || frame.postId <= (last.posts.at(-1)?.id ?? 0)) return data
  return { ...data, pages: data.pages.map((page) => withLastAt(shift(page, { replies: -1, images: -images }), frame.last?.at(-1)?.at ?? last.lastPostAt)) }
}

export function pruneCards(cards: ThreadCard[], slots: number): ThreadCard[] {
  const over = cards.length - slots
  if (over <= 0) return cards
  const pruned = new Set([...cards].sort(cardOrder).filter((card) => !card.sticky).slice(-over))
  return pruned.size === 0 ? cards : cards.filter((card) => !pruned.has(card))
}
