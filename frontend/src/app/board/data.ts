import { type QueryKey, type UseQueryResult, useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { atom, useAtomValue } from 'jotai'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { applyCounts, archivedMoved, keepNewest } from '@/app/board/counts'
import { addLive, dropLive, type GalleryPage, type GalleryPages, type LivePost, readGalleryPage, RETURN_ASKS } from '@/app/board/gallery-pages'
import { asking, fellBehind, framed, newestIs, newestKnown, newLink, takeGap } from '@/app/board/newest'
import { appendPosts, bumpCards, countUnloaded, dropFeedPost, dropPost, feedPostOf, findPost, framedSince, keepHeld, lacksCard, leaveRemoved, markThread, newestCard, prependFeed, pruneCards, putCard, type Removal, stateCards, tailOpen, type ThreadPages, unpostCards, unpostThread, withoutPosts } from '@/app/board/patch'
import { boardKeys } from '@/app/board/keys'
import { boardsCopy, feedCopy, patchLastCards } from '@/app/board/last-lists'
import { askEarly, dropEarly, everyThread, freshRound, sharedThreads } from '@/app/board/lists'
import type { GetAsksResponse } from '@/contracts/ask'
import { FILTERS_WAIT_MS, readSeenFilters } from '@/contracts/board-filters'
import { getBoards, type GetBoardsResponse } from '@/contracts/get-boards'
import { getFeed, type GetFeedResponse, getGallery, type GetGalleryResponse } from '@/contracts/get-feed'
import { getMine, getThread, type GetThreadResponse, hidePostCard, hidePostLink, viewThread } from '@/contracts/get-thread'
import { getArchive } from '@/contracts/get-threads'
import type { Board, BoardCounts, BoardPostCard, BoardPostRemoved, CardPart, FeedPost, Post, ThreadCard } from '@/contracts/model'
import { ApiError, type RequestOptions } from '@/infra/api'
import { NoAnswer } from '@/infra/ask-beside'
import { meAtom, viewerIs } from '@/infra/atoms/auth-atoms'
import { eventsPhaseAtom, holdTopic, onEvents } from '@/infra/events'
import { loadOptions, askNow, comesBack, heldFailure, quietAgain, useFirstLoad, useHeldFailures } from '@/infra/first-load'
import type { ServerFrame } from '@/infra/frames'
import { forgetPicture } from '@/infra/kept-pictures'
import { linkEmbedOf, type LinkEmbed, type PostLink, postLinkOf, withLink } from '@/infra/link-embed'
import { dropOnSignChange } from '@/infra/private-read'
import { queryClient, TAB_LONG } from '@/infra/query-client'
import { learnCovered } from '@/infra/covered-pictures'
import { takeRemoved } from '@/infra/removed-pictures'
import { listenTopic, onRtFrame, rtFresh } from '@/infra/rt/client'
import type { RtFrame } from '@/infra/rt/wire'
import { store } from '@/infra/store'

export { boardKeys }

export function boardColor(hue: number): string {
  return `hsl(${hue} 55% 62%)`
}

function isMissing(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

function retryUnlessMissing(count: number, err: unknown): boolean {
  return count < 3 && !isMissing(err) && !(err instanceof NoAnswer)
}

function failed(query: { error: unknown; isFetching: boolean }): unknown {
  return query.error && !isMissing(query.error) && !query.isFetching ? query.error : null
}

function useFailure(queryKey: QueryKey, query: { error: unknown; isFetching: boolean; refetch: () => Promise<unknown> }) {
  const { failure, retry } = useFirstLoad(queryKey, query.refetch)
  return { failure: failure ?? failed(query), retry }
}

export const COMES_BACK = comesBack('board')

export const FRAMED = { staleTime: Infinity, refetchOnWindowFocus: false } as const

export const FEED_MAX = 72
export const BOARDS_FRESH_MS = 60_000
const GALLERY_FRESH_MS = 60_000
const COUNTS_MS = 500
const GIVEN_UP_MS = 300_000

const heldCounts = new Map<string, BoardCounts>()
let countsTimer: ReturnType<typeof setTimeout> | null = null

async function loadBoards(changed?: number): Promise<GetBoardsResponse> {
  return applyCounts(await getBoards(changed, loadOptions(boardKeys.boards)), heldCounts)
}

export const boardsQuery = { queryKey: boardKeys.boards, queryFn: () => loadBoards(), staleTime: BOARDS_FRESH_MS, refetchOnWindowFocus: true, meta: COMES_BACK, ...TAB_LONG }

export function useBoards() {
  const query = useQuery(boardsQuery)
  return { data: query.data, ...useFailure(boardKeys.boards, query) }
}

function flushCounts() {
  countsTimer = null
  const before = queryClient.getQueryData<GetBoardsResponse>(boardKeys.boards)
  const after = queryClient.setQueryData<GetBoardsResponse>(boardKeys.boards, (data) => applyCounts(data, heldCounts))
  boardsCopy.patch((data) => applyCounts(data, heldCounts))
  for (const board of archivedMoved(before, after)) queryClient.removeQueries({ queryKey: boardKeys.archive(board), type: 'inactive' })
}

function countsFrame(frame: ServerFrame) {
  if (frame.type === 'board_list') {
    void queryClient.fetchQuery({ ...boardsQuery, queryFn: () => loadBoards(frame.at), staleTime: 0 }).catch(() => undefined)
    return
  }
  if (frame.type !== 'board_counts') return
  if (keepNewest(heldCounts, frame) && !countsTimer) countsTimer = setTimeout(flushCounts, COUNTS_MS)
}

export function useListedBoard(slug: string) {
  const query = useBoards()
  return { board: query.data?.boards.find((item) => item.slug === slug) ?? null, loaded: !!query.data, failure: query.failure, retry: query.retry }
}

const FEED_MARK = 'feed'
const removedIds = new Map<number, Removal>()
const arriving = new Map<string, FeedPost[]>()
const filling = new Set<string>()

function listMark(board: string): string {
  return `list:${board}`
}

function threadMark(board: string, slug: string): string {
  return `thread:${board}/${slug}`
}

function fillGap(mark: string, queryKey: QueryKey) {
  const query = queryClient.getQueryCache().find({ queryKey, type: 'active' })
  if (!query || query.state.data === undefined || query.state.fetchStatus !== 'idle' || !takeGap(mark)) return
  readAgain(mark, queryKey)
}

function readAgain(mark: string, queryKey: QueryKey) {
  filling.add(mark)
  void queryClient.refetchQueries({ queryKey, exact: true, type: 'active' }, { cancelRefetch: false }).finally(() => filling.delete(mark))
}

function askOnReturn() {
  freshRound()
  for (const { queryKey, state } of queryClient.getQueryCache().findAll({ queryKey: boardKeys.board, type: 'active' })) {
    if (state.data === undefined) {
      if (state.status === 'error' && Date.now() - state.errorUpdatedAt > GIVEN_UP_MS) void queryClient.refetchQueries({ queryKey, exact: true, type: 'active' }, { cancelRefetch: false })
      continue
    }
    const [, board, list] = queryKey
    if (list === 'threads') readAgain(listMark(String(board)), queryKey)
    else if (list === undefined) readAgain(FEED_MARK, queryKey)
  }
}

function askBoardsOnReturn() {
  if (queryClient.getQueryData(boardKeys.boards) !== undefined) void queryClient.refetchQueries({ queryKey: boardKeys.boards, exact: true, type: 'active' }, { cancelRefetch: false })
}

function fillAfter(mark: string, queryKey: QueryKey) {
  setTimeout(() => fillGap(mark, queryKey), 0)
}

async function withFrames<T>(mark: string, queryKey: QueryKey, ask: (seen: number) => Promise<T>, newest: (data: T) => number, land: (data: T, post: FeedPost) => T, waiting = 0): Promise<T> {
  const held = queryClient.getQueryData<T>(queryKey)
  const seen = held === undefined ? 0 : Math.max(newest(held), newestKnown(mark), waiting)
  const frames = [...(arriving.get(mark) ?? [])]
  arriving.set(mark, frames)
  const answeredUpTo = asking(mark)
  try {
    const data = await ask(seen)
    const upTo = Math.max(newest(data), seen)
    answeredUpTo(upTo)
    return frames.filter((post) => post.postId > upTo && !removedIds.has(post.postId)).reduce(land, data)
  } catch (err) {
    const now = queryClient.getQueryData<T>(queryKey)
    if (filling.has(mark) && now !== undefined) return now
    throw err
  } finally {
    if (arriving.get(mark) === frames) arriving.delete(mark)
    fillAfter(mark, queryKey)
  }
}

const galleryLive = atom<readonly LivePost[]>([])
const galleryStarts = atom(0)
let galleryRound = 0
let galleryBudget = { left: RETURN_ASKS }
let galleryNewest: GetGalleryResponse | null = null

export function keepInGallery(posts: readonly FeedPost[]) {
  const first = queryClient.getQueryData<GalleryPages>(boardKeys.gallery)?.pages[0]
  if (!first) return
  const feed = queryClient.getQueryData<GetFeedResponse>(boardKeys.feed)?.posts ?? []
  store.set(galleryLive, (live) => addLive(live, [...posts, ...feed], first, galleryRound))
}

function toFeed(post: FeedPost) {
  keepInGallery([post])
  const put = (data: GetFeedResponse | undefined) => prependFeed(data, [post], FEED_MAX)
  queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, put)
  feedCopy.patch(put)
}

function landInFeed(post: FeedPost, put: (post: FeedPost) => void): boolean {
  const frames = arriving.get(FEED_MARK)
  frames?.push(post)
  put(post)
  return !!frames || queryClient.getQueryData(boardKeys.feed) !== undefined
}

function landInList(post: FeedPost): boolean {
  const queryKey = boardKeys.threads(post.board)
  const frames = arriving.get(listMark(post.board))
  const cards = queryClient.getQueryData<ThreadCard[]>(queryKey)
  frames?.push(post)
  patchLastCards(post.board, (kept) => landCard(kept, post))
  if (cards) queryClient.setQueryData<ThreadCard[]>(queryKey, landCard(cards, post))
  return !!frames || (!!cards && !lacksCard(cards, post))
}

export function takeOwn(board: string, slug: string, subject: string, post: Post, state = { closed: false, sunk: false }) {
  if (removedIds.has(post.id)) return
  const own = feedPostOf(post, { board, slug, subject }, state)
  landInFeed(own, toFeed)
  landInList(own)
}

function landCard(cards: ThreadCard[], post: FeedPost): ThreadCard[] {
  const next = bumpCards(cards, post) ?? cards
  const slots = slotsOf(post.board)
  return post.kind === 'thread' && slots !== undefined ? pruneCards(next, slots) : next
}

function withoutRemoved(cards: ThreadCard[]): ThreadCard[] {
  return leaveRemoved(cards, removedIds)
}

async function afterWords<T>(queryKey: QueryKey, data: T): Promise<T> {
  const me = store.get(meAtom)
  const words = [...boardKeys.filters, me ?? '']
  if (queryClient.getQueryData(queryKey) !== undefined || !heldFailure(words) || readSeenFilters()?.me === me) return data
  const answer = queryClient.getQueryCache().find({ queryKey: words, exact: true })?.promise
  await Promise.race([answer, new Promise((done) => setTimeout(done, FILTERS_WAIT_MS))]).catch(() => undefined)
  return data
}

type LoadThreads = (board: string, seen: number, options?: RequestOptions) => Promise<ThreadCard[]>

function listThreads(board: string, load: LoadThreads): Promise<ThreadCard[]> {
  const options = loadOptions(boardKeys.threads(board))
  const ask = (seen: number) =>
    load(board, seen, options)
      .then((cards) => afterWords(boardKeys.threads(board), cards))
      .then(withoutRemoved)
  return withFrames(listMark(board), boardKeys.threads(board), ask, newestCard, landCard)
}

export function loadFeed(waiting = 0): Promise<GetFeedResponse> {
  const options = loadOptions(boardKeys.feed)
  const ask = async (seen: number) => {
    const data = await afterWords(boardKeys.feed, await getFeed(seen, options))
    return { ...data, posts: data.posts.filter((post) => !removedIds.has(post.postId)) }
  }
  return withFrames(FEED_MARK, boardKeys.feed, ask, newestInFeed, (data, post) => prependFeed(data, [post], FEED_MAX) ?? data, waiting)
}

async function startGalleryAnew(newest: GetGalleryResponse, round: number) {
  await queryClient.cancelQueries({ queryKey: boardKeys.gallery, exact: true })
  queryClient.setQueryData<GalleryPages>(boardKeys.gallery, { pages: [{ ...newest, readAt: Date.now(), round }], pageParams: [null] })
  store.set(galleryStarts, (starts) => starts + 1)
}

async function galleryPage(before: number | null): Promise<GalleryPage> {
  const ask = async (from: number | null) => {
    const data = await afterWords(boardKeys.gallery, await getGallery(from, loadOptions(boardKeys.gallery)))
    const answer = { ...data, posts: data.posts.filter((post) => !removedIds.has(post.postId)) }
    if (from === null) galleryNewest = answer
    return answer
  }
  const kept = queryClient.getQueryState<GalleryPages>(boardKeys.gallery)
  if (before === null) {
    galleryRound += 1
    if (!kept?.fetchFailureCount) {
      galleryBudget = { left: RETURN_ASKS }
      galleryNewest = null
    }
  }
  const round = galleryRound
  const page = await readGalleryPage(kept?.data, before, round, ask, galleryBudget)
  if (page) return page
  if (galleryNewest && round === galleryRound) await startGalleryAnew(galleryNewest, round)
  throw new Error('the gallery was started anew')
}

export function useGalleryPages(on: boolean) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.gallery,
    queryFn: ({ pageParam }) => galleryPage(pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.next,
    staleTime: GALLERY_FRESH_MS,
    enabled: on,
    meta: COMES_BACK,
    ...TAB_LONG
  })
  const live = useAtomValue(galleryLive)
  const starts = useAtomValue(galleryStarts)
  const { failure, retry } = useFailure(boardKeys.gallery, query)
  const stays = (post: FeedPost) => !removedIds.has(post.postId)
  return {
    listed: query.data?.pages.flatMap((page) => page.posts.filter(stays)),
    starts,
    live: live.filter((one) => one.round >= (query.data?.pages[0]?.round ?? 0)).map(({ post }) => post).filter(stays),
    long: query.hasNextPage || (query.data?.pages.length ?? 0) > 1,
    failure,
    retry,
    unloaded: query.hasNextPage,
    more: query.hasNextPage && !query.isFetching && !query.isFetchNextPageError,
    broken: query.isFetchNextPageError,
    asking: query.isFetching,
    next: () => void query.fetchNextPage()
  }
}

function newestInFeed(data: GetFeedResponse): number {
  return Math.max(0, ...data.posts.map((post) => post.postId))
}

function threadsQuery(board: string, listed: boolean, load: LoadThreads = everyThread) {
  return { queryKey: boardKeys.threads(board), queryFn: () => listThreads(board, load), retry: retryUnlessMissing, retryOnMount: false, enabled: listed, meta: COMES_BACK, ...FRAMED, ...TAB_LONG }
}

function filled(board: string): boolean {
  return queryClient.getQueryData(boardKeys.threads(board)) !== undefined
}

function together(board: string, seen: number, options?: RequestOptions): Promise<ThreadCard[]> {
  return sharedThreads(board, seen, filled, options)
}

export function useThreads(board: string) {
  const boards = useListedBoard(board)
  const listed = !!boards.board
  const early = !!board && !boards.loaded
  const query = useQuery({
    ...threadsQuery(board, listed),
    enabled: ({ state }) => listed || (early && state.status !== 'error'),
    retry: (count, err) => slotsOf(board) !== undefined && retryUnlessMissing(count, err),
    gcTime: listed ? TAB_LONG.gcTime : 0
  })
  const { failure, retry } = useFailure(boardKeys.threads(board), query)
  const unlisted = !listed && (boards.loaded || !!boards.failure)
  return {
    cards: (listed && query.data) || NO_CARDS,
    settled: unlisted || (listed && (!!query.data || query.isError || !!failure)),
    failure: listed ? failure : null,
    retry
  }
}

export function useListOnReturn(board: string, shown: boolean) {
  useEffect(() => {
    if (shown && slotsOf(board) !== undefined && filled(board)) readAgain(listMark(board), boardKeys.threads(board))
  }, [board, shown])
}

const NO_CARDS: ThreadCard[] = []
const NO_BOARDS: readonly Board[] = []

export function answered(result: { isPending: boolean; isFetching: boolean; data?: unknown }): boolean {
  return !result.isPending && !(result.isFetching && result.data === undefined)
}

export function useEveryBoardThreads(listed: readonly Board[] | undefined) {
  const boards = listed ?? NO_BOARDS
  const [waits] = useState(!listed)
  useEffect(() => {
    if (!waits) return
    askEarly()
    return dropEarly
  }, [waits])
  const heldRound = useHeldFailures()
  const combine = useCallback(
    (results: UseQueryResult<ThreadCard[]>[]) => {
      const waiting = results.map((_, i) => heldFailure(boardKeys.threads(boards[i]?.slug ?? '')))
      const failures = results.map((result, i) => waiting[i] ?? failed(result))
      return {
        lists: boards.map((board, i) => ({ board, cards: results[i]?.data ?? NO_CARDS, known: results[i]?.data !== undefined, failed: !!failures[i] })),
        asking: results.some((result) => result.isFetching),
        settled: results.every((result, i) => !!waiting[i] || answered(result)),
        failure: failures.find(Boolean) ?? null,
        retry: () => {
          freshRound()
          results.forEach((result, i) => failures[i] && boards[i] && void askNow(boardKeys.threads(boards[i].slug), result.refetch))
        }
      }
    },
    [boards, heldRound]
  )
  return useQueries({ queries: boards.map((board) => threadsQuery(board.slug, true, together)), combine })
}

export function useArchive(board: string, on: boolean) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.archive(board),
    queryFn: async ({ pageParam }) => afterWords(boardKeys.archive(board), await getArchive(board, pageParam, loadOptions(boardKeys.archive(board)))),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    retry: retryUnlessMissing,
    retryOnMount: false,
    enabled: on,
    meta: COMES_BACK,
    ...FRAMED
  })
  const { failure, retry } = useFailure(boardKeys.archive(board), query)
  const cards = useMemo(() => query.data?.pages.flatMap((page) => page.threads) ?? NO_CARDS, [query.data])
  return {
    board: query.data?.pages[0]?.board ?? null,
    cards,
    pages: query.data?.pages.length ?? 0,
    settled: !!query.data || query.isError || !!failure,
    missing: isMissing(query.error),
    failure,
    retry,
    unloaded: query.hasNextPage,
    more: query.hasNextPage && !query.isFetching && !query.isError,
    next: query.fetchNextPage
  }
}

const ahead = new Map<string, Post[]>()
const forgotten = new Map<string, number>()
const arrivals = new Map<number, number>()
interface CardNews {
  part: CardPart
  card: LinkEmbed | null
  link: PostLink | null
}

const cardsTold = new Map<number, Map<string, CardNews & { heard: number }>>()
let frames = 0

function withTold(post: Post, since = 0): Post {
  const told = cardsTold.get(post.id)
  if (!told) return post
  const next = { ...post }
  for (const { part, card, link, heard } of told.values()) {
    if (heard < since) continue
    if (part !== 'link') next[part] = card
    if (link) next.links = withLink(next.links, link)
  }
  return next
}

function newsKey({ part, link }: CardNews): string {
  return part === 'link' ? `link ${link?.at}` : part
}

function newsOf(frame: BoardPostCard): CardNews {
  return { part: frame.part, card: linkEmbedOf(frame.card), link: postLinkOf(frame.card, frame.at, frame.url) }
}

function tellCard(board: string, slug: string, postId: number, news: CardNews): number {
  const heard = ++frames
  cardsTold.set(postId, new Map(cardsTold.get(postId)).set(newsKey(news), { ...news, heard }))
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(board, slug), (data) => putCard(data, postId, withTold))
  return heard
}

export async function hideCard(board: string, slug: string, post: Post, url = post.card?.url): Promise<void> {
  const link = post.links?.find((one) => one.url === url && !one.hidden) ?? null
  const part = (['card', 'still'] as const).find((one) => post[one]?.url === url) ?? 'link'
  const card = part === 'link' ? link : (post[part] ?? null)
  if (!url || !card) return
  const was: CardNews = { part, card, link }
  const heard = tellCard(board, slug, post.id, { part, card: null, link: link && { url, at: link.at, hidden: true } })
  try {
    await (part === 'card' ? hidePostCard(board, slug, post.id) : hidePostLink(board, slug, post.id, url))
  } catch (err) {
    if (cardsTold.get(post.id)?.get(newsKey(was))?.heard === heard) tellCard(board, slug, post.id, was)
    throw err
  }
}

function aheadKey(board: string, slug: string): string {
  return `${board}/${slug}`
}

function placeAhead(board: string, slug: string) {
  const key = aheadKey(board, slug)
  const queryKey = boardKeys.thread(board, slug)
  const held = ahead.get(key)
  const data = queryClient.getQueryData<ThreadPages>(queryKey)
  if (!held || !data) return
  if (tailOpen(data)) {
    ahead.delete(key)
    queryClient.setQueryData<ThreadPages>(queryKey, appendPosts(data, held.map((post) => withTold(post))))
    return
  }
  const oldestFirst = held.filter((post) => !removedIds.has(post.id)).sort((a, b) => a.at - b.at)
  const counted = oldestFirst.reduce<ThreadPages | undefined>(countUnloaded, data)
  if (counted !== data) queryClient.setQueryData<ThreadPages>(queryKey, counted)
}

export function takePost(board: string, slug: string, post: Post) {
  const key = aheadKey(board, slug)
  arrivals.set(post.id, ++frames)
  ahead.set(key, [...(ahead.get(key) ?? []), post])
  placeAhead(board, slug)
}

function forgetAhead(board: string, slug: string) {
  const key = aheadKey(board, slug)
  const held = ahead.get(key)
  if (!held) return
  ahead.delete(key)
  forgotten.set(key, Math.max(forgotten.get(key) ?? 0, ...held.map((post) => post.id)))
}

function newestForgotten(board: string, slug: string): number {
  const id = forgotten.get(aheadKey(board, slug)) ?? 0
  return removedIds.has(id) ? 0 : id
}

function dropAhead(board: string, slug: string, postId: number) {
  const key = aheadKey(board, slug)
  const held = ahead.get(key)?.filter((post) => post.id !== postId)
  if (held?.length) ahead.set(key, held)
  else ahead.delete(key)
}

function heldPosts(board: string, slug: string): Post[] {
  return queryClient.getQueryData<ThreadPages>(boardKeys.thread(board, slug))?.pages.flatMap((item) => item.thread.posts) ?? []
}

function catchUp(board: string, slug: string) {
  const queryKey = boardKeys.thread(board, slug)
  if (queryClient.getQueryData(queryKey)) void queryClient.refetchQueries({ queryKey, exact: true, type: 'active' })
}

async function threadPage(board: string, slug: string, after: number): Promise<GetThreadResponse> {
  const mark = threadMark(board, slug)
  const since = frames + 1
  const seen = Math.max(after, heldPosts(board, slug).at(-1)?.id ?? 0, newestKnown(mark), newestForgotten(board, slug))
  const answeredUpTo = asking(mark)
  try {
    const page = await getThread(board, slug, after, seen, loadOptions(boardKeys.thread(board, slug)))
    if (newestForgotten(board, slug) > seen) return await threadPage(board, slug, after)
    answeredUpTo(page.thread.hasMoreAfter ? null : Math.max(seen, page.thread.posts.at(-1)?.id ?? 0))
    const cached = heldPosts(board, slug)
    const told = { ...page, thread: { ...page.thread, posts: page.thread.posts.map((post) => withTold(post, since)) } }
    return keepHeld(told, framedSince(cached, arrivals, since), after)
  } finally {
    fillAfter(mark, boardKeys.thread(board, slug))
  }
}

export function useThreadPosts(board: string, slug: string) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.thread(board, slug),
    queryFn: ({ pageParam }) => threadPage(board, slug, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, lastParam) => (last.thread.hasMoreAfter ? (last.thread.posts.at(-1)?.id ?? lastParam) : undefined),
    retry: retryUnlessMissing,
    enabled: !!board && !!slug,
    meta: COMES_BACK,
    ...FRAMED
  })
  useEffect(() => placeAhead(board, slug), [query.data, board, slug])
  const { failure, retry } = useFailure(boardKeys.thread(board, slug), query)
  const pages = query.data?.pages ?? []
  const last = pages.at(-1)
  const { hasNextPage, fetchNextPage } = query
  const runs = useRef(0)
  const loadMore = async (): Promise<unknown> => {
    const next = await fetchNextPage()
    return next.isFetchNextPageError ? next.error : null
  }
  return {
    board: last?.board ?? null,
    thread: last ? { ...withoutPosts(last, removedIds).thread, posts: pages.flatMap((page) => page.thread.posts).filter((post) => !removedIds.has(post.id)) } : null,
    missing: isMissing(query.error),
    failure,
    retry,
    fresh: query.isFetchedAfterMount && !query.isFetching,
    more: hasNextPage && !query.isFetching && !query.isFetchNextPageError,
    rest: hasNextPage,
    loadMore,
    loadToEnd: async (): Promise<unknown> => {
      const run = ++runs.current
      let more = hasNextPage
      while (more) {
        const next = await fetchNextPage()
        if (run !== runs.current) return null
        if (next.isFetchNextPageError) return next.error
        more = next.hasNextPage
      }
      return null
    }
  }
}

dropOnSignChange({ predicate: ({ queryKey }) => queryKey[0] === 'board' && queryKey[2] === 'mine' })

export function useMine(board: string, slug: string): { mine: Set<number>; hidesCards: boolean } {
  const me = useAtomValue(meAtom)
  const queryKey = [...boardKeys.mine(board, slug), me ?? '']
  const query = useQuery({ queryKey, queryFn: () => getMine(board, slug, quietAgain(queryKey)), enabled: () => !!board && !!slug && viewerIs(me), meta: me ? comesBack() : undefined })
  return { mine: new Set(query.data?.postIds ?? []), hidesCards: !!query.data?.hidesCards }
}

export function useThreadView(board: string, slug: string) {
  useEffect(() => {
    if (board && slug) viewThread(board, slug).catch(() => undefined)
  }, [board, slug])
}

export function askedPosts(asks: GetAsksResponse | undefined, board: string, slug: string): Set<number> {
  return new Set((asks?.requests ?? []).filter((item) => !item.incoming && item.board === board && item.slug === slug).map((item) => item.postId))
}

export { useAsks } from '@/infra/use-asks'

function slotsOf(board: string): number | undefined {
  return queryClient.getQueryData<GetBoardsResponse>(boardKeys.boards)?.boards.find((item) => item.slug === board)?.slots
}

function newestFrame(board: string, slug: string, frame: RtFrame) {
  if (frame.type !== 'newest') return
  if (slug && typeof frame.post === 'number') {
    newestIs(threadMark(board, slug), frame.post)
    fillGap(threadMark(board, slug), boardKeys.thread(board, slug))
  }
  const newest = (frame.boards ?? {}) as Record<string, number>
  const ids = Object.values(newest)
  if (ids.length === 0) return
  for (const [slug, id] of Object.entries(newest)) {
    newestIs(listMark(slug), id)
    fillGap(listMark(slug), boardKeys.threads(slug))
  }
  newestIs(FEED_MARK, Math.max(...ids))
  fillGap(FEED_MARK, boardKeys.feed)
}

function onBoardFrames(take: (frame: ServerFrame) => void, board = '', slug = ''): () => void {
  const topics = slug ? ['board:feed', `board:${board}:${slug}`] : ['board:feed']
  const releases = topics.map(holdTopic)
  const quiet = topics.map((topic) => listenTopic(topic, (frame) => newestFrame(board, slug, frame)))
  const askNewest = () => {
    newLink()
    forgetAhead(board, slug)
    queueMicrotask(() => rtFresh(...topics))
  }
  const lost = onRtFrame((frame) => {
    if (frame.type === 'behind') fellBehind()
  })
  let opened = store.get(eventsPhaseAtom) === 'open'
  if (opened) askNewest()
  const off = onEvents((frame) => {
    if (frame.type !== 'link') {
      if (frame.type === 'board_picture_removed') takeRemoved(frame.srcs)
      learnCovered(frame)
      take(frame)
      return
    }
    if (frame.phase !== 'open') return
    askNewest()
    if (opened) dropEarly()
    if (opened) freshRound()
    if (opened) for (const queryKey of [boardKeys.boards, boardKeys.board, boardKeys.filters]) void queryClient.invalidateQueries({ queryKey })
    opened = true
  })
  return () => {
    off()
    lost()
    for (const release of [...quiet, ...releases]) release()
    forgetAhead(board, slug)
  }
}

function feedFrame(frame: ServerFrame, put = toFeed) {
  if (frame.type !== 'board_feed') return
  const list = listMark(frame.board)
  framed(list, frame.postId, landInList(frame))
  framed(FEED_MARK, frame.postId, landInFeed(frame, put))
  fillAfter(list, boardKeys.threads(frame.board))
}

function picturesOf(frame: BoardPostRemoved): number {
  const post =
    findPost(queryClient.getQueryData<ThreadPages>(boardKeys.thread(frame.board, frame.slug)), frame.postId) ??
    queryClient.getQueryData<GetFeedResponse>(boardKeys.feed)?.posts.find((item) => item.postId === frame.postId)
  const cards = queryClient.getQueryData<ThreadCard[]>(boardKeys.threads(frame.board)) ?? []
  const shown = cards.flatMap((card) => [card.opNum === frame.postId ? card.thumb : null, ...(card.last ?? []).map((item) => (item.no === frame.postId ? item.thumb : null))])
  for (const src of [...(post ? post.images.map((image) => image.src) : []), post?.file?.poster, ...shown]) if (src) forgetPicture(src)
  return frame.images ?? post?.images.length ?? 0
}

function dropFromGallery(postId: number) {
  store.set(galleryLive, (live) => dropLive(live, postId))
  const kept = queryClient.getQueryState<GalleryPages>(boardKeys.gallery)
  if (!kept?.data?.pages.some((page) => page.posts.some((post) => post.postId === postId))) return
  const pages = kept.data.pages.map((page) => dropFeedPost(page, postId) ?? page)
  queryClient.setQueryData<GalleryPages>(boardKeys.gallery, { ...kept.data, pages }, { updatedAt: kept.dataUpdatedAt })
}

export function removedFrame(frame: ServerFrame): number | null {
  if (frame.type !== 'board_post_removed') return null
  if (!removedIds.has(frame.postId)) {
    const removal = { frame, images: picturesOf(frame) }
    removedIds.set(frame.postId, removal)
    const without = (cards: ThreadCard[] | undefined) => unpostCards(cards, frame.postId, removedIds)
    queryClient.setQueryData<ThreadPages>(boardKeys.thread(frame.board, frame.slug), (data) => unpostThread(data, removal))
    queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), without)
    patchLastCards(frame.board, without)
  }
  const drop = (data: GetFeedResponse | undefined) => dropFeedPost(data, frame.postId)
  queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, drop)
  feedCopy.patch(drop)
  dropFromGallery(frame.postId)
  return frame.postId
}

function stateFrame(frame: ServerFrame) {
  if (frame.type !== 'board_thread_state') return
  dropEarly()
  const placed = (cards: ThreadCard[] | undefined) => stateCards(cards, frame)
  queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), placed)
  patchLastCards(frame.board, placed)
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(frame.board, frame.slug), (data) => markThread(data, { archived: frame.archived, closed: frame.closed }))
}

function threadFrame(board: string, slug: string, frame: ServerFrame) {
  if (frame.type !== 'board_post' && frame.type !== 'board_post_removed' && frame.type !== 'board_post_card') return
  if (frame.board !== board || frame.slug !== slug) return
  const key = boardKeys.thread(board, slug)
  if (frame.type === 'board_post') {
    framed(threadMark(board, slug), frame.post.id, true)
    takePost(board, slug, frame.post)
    queryClient.setQueryData<ThreadPages>(key, (data) => markThread(data, { closed: frame.closed }))
  }
  if (frame.type === 'board_post_card') tellCard(board, slug, frame.postId, newsOf(frame))
  if (frame.type === 'board_post_removed') {
    cardsTold.delete(frame.postId)
    dropAhead(board, slug, frame.postId)
    queryClient.setQueryData<ThreadPages>(key, (data) => dropPost(data, frame.postId))
  }
}

export function useFeedEvents(take: (post: FeedPost) => void, drop: (postId: number) => void) {
  const latest = useRef({ take, drop })
  useEffect(() => {
    latest.current = { take, drop }
  })
  useEffect(
    () =>
      onBoardFrames((frame) => {
        feedFrame(frame, latest.current.take)
        stateFrame(frame)
        countsFrame(frame)
        const removed = removedFrame(frame)
        if (removed !== null) latest.current.drop(removed)
      }),
    []
  )
  useEffect(askOnReturn, [])
  useEffect(askBoardsOnReturn, [])
}

export function useFeedFrames() {
  useEffect(
    () =>
      onBoardFrames((frame) => {
        feedFrame(frame)
        removedFrame(frame)
        stateFrame(frame)
        countsFrame(frame)
      }),
    []
  )
  useEffect(askOnReturn, [])
}

export function useBoardEvents(board: string, slug: string) {
  useEffect(
    () =>
      onBoardFrames(
        (frame) => {
          feedFrame(frame)
          removedFrame(frame)
          stateFrame(frame)
          countsFrame(frame)
          threadFrame(board, slug, frame)
        },
        board,
        slug
      ),
    [board, slug]
  )
  useEffect(() => catchUp(board, slug), [board, slug])
}
