import { type UseQueryResult, useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useCallback, useEffect, useRef } from 'react'

import { applyCounts, archivedMoved, keepNewest } from '@/app/board/counts'
import { appendPosts, bumpCards, dropFeedPost, dropPost, findPost, framedSince, keepHeld, leaveRemoved, markThread, pruneCards, type Removal, stateCards, tailOpen, type ThreadPages, unpostCards } from '@/app/board/patch'
import { everyThread, freshRound, sharedThreads } from '@/app/board/lists'
import { ASKS_KEY, type GetAsksResponse } from '@/contracts/ask'
import { getBoards, type GetBoardsResponse } from '@/contracts/get-boards'
import type { GetFeedResponse } from '@/contracts/get-feed'
import { getMine, getThread, viewThread } from '@/contracts/get-thread'
import { getArchive } from '@/contracts/get-threads'
import type { Board, BoardCounts, BoardPostRemoved, FeedPost, Post, ThreadCard } from '@/contracts/model'
import { ApiError } from '@/infra/api'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { eventsPhaseAtom, holdTopic, onEvents } from '@/infra/events'
import type { ServerFrame } from '@/infra/frames'
import { queryClient } from '@/infra/query-client'
import { store } from '@/infra/store'

export const boardKeys = {
  boards: ['boards'] as const,
  board: ['board'] as const,
  feed: ['board', 'feed'] as const,
  threads: (board: string) => ['board', board, 'threads'] as const,
  archive: (board: string) => ['board', board, 'archive'] as const,
  thread: (board: string, slug: string) => ['board', board, 'thread', slug] as const,
  mine: (board: string, slug: string) => ['board', board, 'mine', slug] as const,
  filters: ['board-filters'] as const,
  asks: ASKS_KEY
}

export function boardColor(hue: number): string {
  return `hsl(${hue} 55% 62%)`
}

function isMissing(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

function retryUnlessMissing(count: number, err: unknown): boolean {
  return count < 3 && !isMissing(err)
}

function failed(query: { error: unknown; isFetching: boolean }): unknown {
  return query.error && !isMissing(query.error) && !query.isFetching ? query.error : null
}

export const FRAMED = { staleTime: Infinity, refetchOnWindowFocus: false } as const

export const BOARDS_FRESH_MS = 60_000
const COUNTS_MS = 500

const heldCounts = new Map<string, BoardCounts>()
let countsTimer: ReturnType<typeof setTimeout> | null = null

async function loadBoards(changed?: number): Promise<GetBoardsResponse> {
  return applyCounts(await getBoards(changed), heldCounts)
}

export const boardsQuery = { queryKey: boardKeys.boards, queryFn: () => loadBoards(), staleTime: BOARDS_FRESH_MS, refetchOnWindowFocus: true }

export function useBoards() {
  const query = useQuery(boardsQuery)
  return { data: query.data, failure: failed(query), retry: query.refetch }
}

function flushCounts() {
  countsTimer = null
  const before = queryClient.getQueryData<GetBoardsResponse>(boardKeys.boards)
  const after = queryClient.setQueryData<GetBoardsResponse>(boardKeys.boards, (data) => applyCounts(data, heldCounts))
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

function withoutRemoved(cards: ThreadCard[]): ThreadCard[] {
  return leaveRemoved(cards, removedIds)
}

function threadsQuery(board: string, listed: boolean, load: (board: string) => Promise<ThreadCard[]> = everyThread) {
  return { queryKey: boardKeys.threads(board), queryFn: () => load(board).then(withoutRemoved), retry: retryUnlessMissing, retryOnMount: false, enabled: listed, ...FRAMED }
}

function filled(board: string): boolean {
  return queryClient.getQueryData(boardKeys.threads(board)) !== undefined
}

function firstFill(board: string): Promise<ThreadCard[]> {
  return sharedThreads(board, filled)
}

export function useThreads(board: string) {
  const boards = useListedBoard(board)
  const listed = !!boards.board
  const early = !!board && !boards.loaded
  const query = useQuery({
    ...threadsQuery(board, listed),
    enabled: ({ state }) => listed || (early && state.status !== 'error'),
    retry: (count, err) => slotsOf(board) !== undefined && retryUnlessMissing(count, err),
    gcTime: listed ? undefined : 0
  })
  const unlisted = !listed && (boards.loaded || !!boards.failure)
  return {
    cards: (listed && query.data) || [],
    settled: unlisted || (listed && (!!query.data || query.isError)),
    failure: listed ? failed(query) : null,
    retry: query.refetch
  }
}

const NO_CARDS: ThreadCard[] = []

export function answered(result: { isPending: boolean; isFetching: boolean; data?: unknown }): boolean {
  return !result.isPending && !(result.isFetching && result.data === undefined)
}

export function useEveryBoardThreads(boards: readonly Board[]) {
  const combine = useCallback(
    (results: UseQueryResult<ThreadCard[]>[]) => {
      const broken = results.filter((result) => failed(result))
      return {
        lists: boards.map((board, i) => ({ board, cards: results[i]?.data ?? NO_CARDS })),
        settled: results.every(answered),
        failure: broken[0]?.error ?? null,
        retry: () => {
          freshRound()
          for (const result of broken) void result.refetch()
        }
      }
    },
    [boards]
  )
  return useQueries({ queries: boards.map((board) => threadsQuery(board.slug, true, firstFill)), combine })
}

export function useArchive(board: string, on: boolean) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.archive(board),
    queryFn: ({ pageParam }) => getArchive(board, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    retry: retryUnlessMissing,
    retryOnMount: false,
    enabled: on,
    ...FRAMED
  })
  return {
    board: query.data?.pages[0]?.board ?? null,
    cards: query.data?.pages.flatMap((page) => page.threads) ?? [],
    pages: query.data?.pages.length ?? 0,
    settled: !!query.data || query.isError,
    missing: isMissing(query.error),
    failure: failed(query),
    retry: query.refetch,
    more: query.hasNextPage && !query.isFetching && !query.isError,
    next: query.fetchNextPage
  }
}

const ahead = new Map<string, Post[]>()
const arrivals = new Map<number, number>()
const removedIds = new Map<number, Removal>()
let frames = 0

function aheadKey(board: string, slug: string): string {
  return `${board}/${slug}`
}

function placeAhead(board: string, slug: string) {
  const key = aheadKey(board, slug)
  const held = ahead.get(key)
  if (!held || !tailOpen(queryClient.getQueryData<ThreadPages>(boardKeys.thread(board, slug)))) return
  ahead.delete(key)
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(board, slug), (data) => appendPosts(data, held))
}

export function takePost(board: string, slug: string, post: Post) {
  const key = aheadKey(board, slug)
  arrivals.set(post.id, ++frames)
  ahead.set(key, [...(ahead.get(key) ?? []), post])
  placeAhead(board, slug)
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

async function threadPage(board: string, slug: string, after: number) {
  const since = frames + 1
  const page = await getThread(board, slug, after, heldPosts(board, slug).at(-1)?.id)
  const cached = heldPosts(board, slug)
  return keepHeld(page, framedSince(cached, arrivals, since), after)
}

export function useThreadPosts(board: string, slug: string) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.thread(board, slug),
    queryFn: ({ pageParam }) => threadPage(board, slug, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, lastParam) => (last.thread.hasMoreAfter ? (last.thread.posts.at(-1)?.id ?? lastParam) : undefined),
    retry: retryUnlessMissing,
    enabled: !!board && !!slug,
    ...FRAMED
  })
  useEffect(() => placeAhead(board, slug), [query.data, board, slug])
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
    thread: last ? { ...last.thread, posts: pages.flatMap((page) => page.thread.posts).filter((post) => !removedIds.has(post.id)) } : null,
    missing: isMissing(query.error),
    failure: failed(query),
    retry: query.refetch,
    more: hasNextPage && !query.isFetching && !query.isFetchNextPageError,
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

export function useMine(board: string, slug: string): Set<number> {
  const me = useAtomValue(meAtom)
  const query = useQuery({ queryKey: [...boardKeys.mine(board, slug), me ?? ''], queryFn: () => getMine(board, slug), enabled: !!board && !!slug })
  return new Set(query.data?.postIds ?? [])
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

function onBoardFrames(topics: string[], take: (frame: ServerFrame) => void): () => void {
  const releases = topics.map(holdTopic)
  let opened = store.get(eventsPhaseAtom) === 'open'
  const off = onEvents((frame) => {
    if (frame.type !== 'link') {
      take(frame)
      return
    }
    if (frame.phase !== 'open') return
    if (opened) for (const queryKey of [boardKeys.boards, boardKeys.board, boardKeys.filters]) void queryClient.invalidateQueries({ queryKey })
    opened = true
  })
  return () => {
    off()
    for (const release of releases) release()
  }
}

function feedFrame(frame: ServerFrame): FeedPost | null {
  if (frame.type !== 'board_feed') return null
  const cards = queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), (cards) => bumpCards(cards, frame))
  const slots = slotsOf(frame.board)
  if (frame.kind === 'thread' && cards && slots !== undefined) {
    queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), pruneCards(cards, slots))
  }
  return frame
}

function picturesOf(frame: BoardPostRemoved): number {
  if (frame.images !== undefined) return frame.images
  const post =
    findPost(queryClient.getQueryData<ThreadPages>(boardKeys.thread(frame.board, frame.slug)), frame.postId) ??
    queryClient.getQueryData<GetFeedResponse>(boardKeys.feed)?.posts.find((item) => item.postId === frame.postId)
  return post?.images.length ?? 0
}

export function removedFrame(frame: ServerFrame): number | null {
  if (frame.type !== 'board_post_removed') return null
  if (!removedIds.has(frame.postId)) {
    removedIds.set(frame.postId, { frame, images: picturesOf(frame) })
    queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), (cards) => unpostCards(cards, frame.postId, removedIds))
  }
  queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, (data) => dropFeedPost(data, frame.postId))
  return frame.postId
}

function stateFrame(frame: ServerFrame) {
  if (frame.type !== 'board_thread_state') return
  queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), (cards) => stateCards(cards, frame))
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(frame.board, frame.slug), (data) => markThread(data, { archived: frame.archived, closed: frame.closed }))
}

function threadFrame(board: string, slug: string, frame: ServerFrame) {
  if (frame.type !== 'board_post' && frame.type !== 'board_post_removed') return
  if (frame.board !== board || frame.slug !== slug) return
  const key = boardKeys.thread(board, slug)
  if (frame.type === 'board_post') {
    takePost(board, slug, frame.post)
    queryClient.setQueryData<ThreadPages>(key, (data) => markThread(data, { closed: frame.closed }))
  }
  if (frame.type === 'board_post_removed') {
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
      onBoardFrames(['board:feed'], (frame) => {
        const post = feedFrame(frame)
        if (post) latest.current.take(post)
        stateFrame(frame)
        countsFrame(frame)
        const removed = removedFrame(frame)
        if (removed !== null) latest.current.drop(removed)
      }),
    []
  )
}

export function useFeedFrames() {
  useEffect(
    () =>
      onBoardFrames(['board:feed'], (frame) => {
        feedFrame(frame)
        removedFrame(frame)
        stateFrame(frame)
        countsFrame(frame)
      }),
    []
  )
}

export function useBoardEvents(board: string, slug: string) {
  useEffect(
    () =>
      onBoardFrames(slug ? ['board:feed', `board:${board}:${slug}`] : ['board:feed'], (frame) => {
        feedFrame(frame)
        removedFrame(frame)
        stateFrame(frame)
        countsFrame(frame)
        threadFrame(board, slug, frame)
      }),
    [board, slug]
  )
  useEffect(() => catchUp(board, slug), [board, slug])
}
