import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useEffect, useRef } from 'react'

import {
  appendPosts,
  bumpCards,
  countBoards,
  dropFeedPost,
  dropPost,
  findPost,
  keepHeld,
  markThread,
  postCounts,
  stateCards,
  stateCounts,
  tailOpen,
  type ThreadPages,
  unpostCards,
  unpostCounts
} from '@/app/board/patch'
import { getAsks } from '@/contracts/ask'
import { getBoards, type GetBoardsResponse } from '@/contracts/get-boards'
import type { GetFeedResponse } from '@/contracts/get-feed'
import { getMine, getThread } from '@/contracts/get-thread'
import { getArchive, getThreads, type GetThreadsResponse } from '@/contracts/get-threads'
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

export function useBoards() {
  return useQuery({ queryKey: boardKeys.boards, queryFn: getBoards })
}

export function useListedBoard(slug: string) {
  const query = useBoards()
  return { board: query.data?.boards.find((item) => item.slug === slug) ?? null, loaded: !!query.data, failure: failed(query), retry: query.refetch }
}

async function everyThread(board: string): Promise<ThreadCard[]> {
  const cards = new Map<string, ThreadCard>()
  let cursor: string | null = null
  do {
    const page: GetThreadsResponse = await getThreads(board, cursor)
    for (const card of page.threads) if (!cards.has(card.slug)) cards.set(card.slug, card)
    cursor = page.next
  } while (cursor)
  return [...cards.values()]
}

function threadsQuery(board: string, listed: boolean) {
  return { queryKey: boardKeys.threads(board), queryFn: () => everyThread(board), retry: retryUnlessMissing, enabled: listed }
}

export function useThreads(board: string): ThreadCard[] {
  const listed = !!useListedBoard(board).board
  return useQuery(threadsQuery(board, listed)).data ?? []
}

export function useEveryBoardThreads(boards: readonly Board[]): { board: Board; cards: ThreadCard[] }[] {
  const results = useQueries({ queries: boards.map((board) => threadsQuery(board.slug, true)) })
  return boards.map((board, i) => ({ board, cards: results[i]?.data ?? [] }))
}

export function useArchive(board: string, on: boolean) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.archive(board),
    queryFn: ({ pageParam }) => getArchive(board, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    retry: retryUnlessMissing,
    enabled: on
  })
  return {
    board: query.data?.pages[0]?.board ?? null,
    cards: query.data?.pages.flatMap((page) => page.threads) ?? [],
    missing: isMissing(query.error),
    more: query.hasNextPage && !query.isFetchingNextPage,
    next: query.fetchNextPage
  }
}

const ahead = new Map<string, Post[]>()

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
  ahead.set(key, [...(ahead.get(key) ?? []), post])
  placeAhead(board, slug)
}

async function threadPage(board: string, slug: string, after: number) {
  const page = await getThread(board, slug, after)
  const held = queryClient.getQueryData<ThreadPages>(boardKeys.thread(board, slug))?.pages.flatMap((item) => item.thread.posts) ?? []
  return keepHeld(page, held, after)
}

export function useThreadPosts(board: string, slug: string) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.thread(board, slug),
    queryFn: ({ pageParam }) => threadPage(board, slug, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, lastParam) => (last.thread.hasMoreAfter ? (last.thread.posts.at(-1)?.id ?? lastParam) : undefined),
    retry: retryUnlessMissing,
    enabled: !!board && !!slug
  })
  useEffect(() => placeAhead(board, slug), [query.data, board, slug])
  const pages = query.data?.pages ?? []
  const last = pages.at(-1)
  const { hasNextPage, fetchNextPage } = query
  return {
    board: last?.board ?? null,
    thread: last ? { ...last.thread, posts: pages.flatMap((page) => page.thread.posts) } : null,
    missing: isMissing(query.error),
    failure: failed(query),
    retry: query.refetch,
    more: hasNextPage && !query.isFetching,
    loadMore: fetchNextPage,
    loadToEnd: async () => {
      let more = hasNextPage
      while (more) more = (await fetchNextPage()).hasNextPage
    }
  }
}

export function useMine(board: string, slug: string): Set<number> {
  const me = useAtomValue(meAtom)
  const query = useQuery({ queryKey: [...boardKeys.mine(board, slug), me ?? ''], queryFn: () => getMine(board, slug), enabled: !!board && !!slug })
  return new Set(query.data?.postIds ?? [])
}

export function useAsks() {
  const me = useAtomValue(meAtom)
  return useQuery({ queryKey: [...boardKeys.asks, me ?? ''], queryFn: getAsks })
}

function cardIn(board: string, slug: string): ThreadCard | undefined {
  return queryClient.getQueryData<ThreadCard[]>(boardKeys.threads(board))?.find((card) => card.slug === slug)
}

function count(board: string, by: SiteTotals) {
  queryClient.setQueryData<GetBoardsResponse>(boardKeys.boards, (data) => countBoards(data, board, by))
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
  queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(frame.board), (cards) => bumpCards(cards, frame))
  return frame
}

function threadFrame(board: string, slug: string, frame: ServerFrame) {
  if (frame.type !== 'board_post' && frame.type !== 'board_post_removed' && frame.type !== 'board_thread_state') return
  if (frame.board !== board || frame.slug !== slug) return
  const key = boardKeys.thread(board, slug)
  if (frame.type === 'board_post') {
    takePost(board, slug, frame.post)
    queryClient.setQueryData<ThreadPages>(key, (data) => markThread(data, { closed: frame.closed }))
  }
  if (frame.type === 'board_post_removed') {
    const post = findPost(queryClient.getQueryData<ThreadPages>(key), frame.postId)
    if (post && !post.op) {
      count(board, unpostCounts(post))
      queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(board), (cards) => unpostCards(cards, slug, post))
    }
    queryClient.setQueryData<ThreadPages>(key, (data) => dropPost(data, frame.postId))
    queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, (data) => dropFeedPost(data, frame.postId))
  }
  if (frame.type === 'board_thread_state') {
    count(board, stateCounts(frame, cardIn(board, slug)))
    queryClient.setQueryData<ThreadCard[]>(boardKeys.threads(board), (cards) => stateCards(cards, frame))
    queryClient.setQueryData<ThreadPages>(key, (data) => markThread(data, { archived: frame.archived, closed: frame.closed }))
  }
}

export function useFeedEvents(take?: (post: FeedPost) => void) {
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })
  useEffect(
    () =>
      onBoardFrames(['board:feed'], (frame) => {
        const post = feedFrame(frame)
        if (post) latest.current?.(post)
      }),
    []
  )
}

export function useBoardEvents(board: string, slug: string) {
  useEffect(
    () =>
      onBoardFrames(slug ? ['board:feed', `board:${board}:${slug}`] : ['board:feed'], (frame) => {
        feedFrame(frame)
        threadFrame(board, slug, frame)
      }),
    [board, slug]
  )
}
