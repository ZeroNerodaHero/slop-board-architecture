import { type UseQueryResult, useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useCallback, useEffect, useRef } from 'react'

import {
  appendPosts,
  bumpCards,
  countBoards,
  dropFeedPost,
  dropPost,
  findPost,
  framedSince,
  keepHeld,
  markThread,
  postCounts,
  pruneCards,
  stateCards,
  stateCounts,
  tailOpen,
  type ThreadPages,
  unpostCards,
  unpostCounts
} from '@/app/board/patch'
import { everyThread, freshRound, sharedThreads } from '@/app/board/lists'
import { getAsks, type GetAsksResponse } from '@/contracts/ask'
import { getBoards, type GetBoardsResponse } from '@/contracts/get-boards'
import type { GetFeedResponse } from '@/contracts/get-feed'
import { getMine, getThread, viewThread } from '@/contracts/get-thread'
import { getArchive } from '@/contracts/get-threads'
import type { Board, FeedPost, Post, SiteTotals, ThreadCard } from '@/contracts/model'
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
  asks: ['board-asks'] as const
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

export function useBoards() {
  const query = useQuery({ queryKey: boardKeys.boards, queryFn: getBoards, staleTime: BOARDS_FRESH_MS, refetchOnWindowFocus: true })
  return { data: query.data, failure: failed(query), retry: query.refetch }
}

export function useListedBoard(slug: string) {
  const query = useBoards()
  return { board: query.data?.boards.find((item) => item.slug === slug) ?? null, loaded: !!query.data, failure: query.failure, retry: query.retry }
}

function threadsQuery(board: string, listed: boolean, load: (board: string) => Promise<ThreadCard[]> = everyThread) {
  return { queryKey: boardKeys.threads(board), queryFn: () => load(board), retry: retryUnlessMissing, retryOnMount: false, enabled: listed, ...FRAMED }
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
  const query = useQuery(threadsQuery(board, listed))
  const unlisted = !listed && (boards.loaded || !!boards.failure)
  return { cards: query.data ?? [], settled: unlisted || !!query.data || query.isError, failure: failed(query), retry: query.refetch }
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

async function threadPage(board: string, slug: string, after: number) {
  const since = frames + 1
  const page = await getThread(board, slug, after)
  const cached = queryClient.getQueryData<ThreadPages>(boardKeys.thread(board, slug))?.pages.flatMap((item) => item.thread.posts) ?? []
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
  const loadMore = async (): Promise<unknown> => {
    const next = await fetchNextPage()
    return next.isFetchNextPageError ? next.error : null
  }
  return {
    board: last?.board ?? null,
    thread: last ? { ...last.thread, posts: pages.flatMap((page) => page.thread.posts) } : null,
    missing: isMissing(query.error),
    failure: failed(query),
    retry: query.refetch,
    more: hasNextPage && !query.isFetching && !query.isError,
    loadMore,
    loadToEnd: async (): Promise<unknown> => {
      let more = hasNextPage
      while (more) {
        const next = await fetchNextPage()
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

export function useAsks() {
  const me = useAtomValue(meAtom)
  return useQuery({ queryKey: [...boardKeys.asks, me ?? ''], queryFn: getAsks })
}

function cardIn(board: string, slug: string): ThreadCard | undefined {
  return queryClient.getQueryData<ThreadCard[]>(boardKeys.threads(board))?.find((card) => card.slug === slug)
}

function count(board: string, by: SiteTotals | null) {
  if (!by || by.archived > 0) queryClient.removeQueries({ queryKey: boardKeys.archive(board), type: 'inactive' })
  if (!by) {
    void queryClient.invalidateQueries({ queryKey: boardKeys.boards })
    return
  }
  queryClient.setQueryData<GetBoardsResponse>(boardKeys.boards, (data) => countBoards(data, board, by))
}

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
  count(frame.board, postCounts(frame, cardIn(frame.board, frame.slug)))
  const cards = queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), (cards) => bumpCards(cards, frame))
  const slots = slotsOf(frame.board)
  if (frame.kind === 'thread' && cards && slots !== undefined) {
    const pruned = pruneCards(cards, slots)
    queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), pruned.cards)
    count(frame.board, pruned.by)
  }
  return frame
}

function removedFrame(frame: ServerFrame): number | null {
  if (frame.type !== 'board_post_removed') return null
  queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, (data) => dropFeedPost(data, frame.postId))
  return frame.postId
}

function stateFrame(frame: ServerFrame) {
  if (frame.type !== 'board_thread_state') return
  count(frame.board, stateCounts(frame, cardIn(frame.board, frame.slug)))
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
    const post = findPost(queryClient.getQueryData<ThreadPages>(key), frame.postId)
    if (post) {
      count(board, unpostCounts(post, cardIn(board, slug)))
      queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(board), (cards) => unpostCards(cards, slug, post))
    }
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
        threadFrame(board, slug, frame)
      }),
    [board, slug]
  )
}
