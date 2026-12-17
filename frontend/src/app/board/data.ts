import { type InfiniteData, useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useEffect, useRef } from 'react'

import { getAsks } from '@/contracts/ask'
import { getBoards } from '@/contracts/get-boards'
import { type GetThreadResponse, getMine, getThread } from '@/contracts/get-thread'
import { getArchive, getThreads, type GetThreadsResponse } from '@/contracts/get-threads'
import type { Board, FeedPost, Post, ThreadCard } from '@/contracts/model'
import { ApiError } from '@/infra/api'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { eventsPhaseAtom, holdTopic, onEvents } from '@/infra/events'
import type { ServerFrame } from '@/infra/frames'
import { queryClient } from '@/infra/query-client'
import { store } from '@/infra/store'

type ThreadPages = InfiniteData<GetThreadResponse, number>

export const boardKeys = {
  boards: ['boards'] as const,
  board: ['board'] as const,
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

export function useBoards() {
  return useQuery({ queryKey: boardKeys.boards, queryFn: getBoards })
}

export function useBoard(slug: string) {
  const data = useBoards().data
  const board = data?.boards.find((item) => item.slug === slug) ?? null
  return { board, gone: !!data && !board }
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

function threadsQuery(board: string) {
  return { queryKey: boardKeys.threads(board), queryFn: () => everyThread(board) }
}

export function useThreads(board: string): ThreadCard[] {
  return useQuery(threadsQuery(board)).data ?? []
}

export function useEveryBoardThreads(boards: readonly Board[]): { board: Board; cards: ThreadCard[] }[] {
  const results = useQueries({ queries: boards.map((board) => threadsQuery(board.slug)) })
  return boards.map((board, i) => ({ board, cards: results[i]?.data ?? [] }))
}

export function useArchive(board: string, on: boolean) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.archive(board),
    queryFn: ({ pageParam }) => getArchive(board, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: on
  })
  return { cards: query.data?.pages.flatMap((page) => page.threads) ?? [], more: query.hasNextPage && !query.isFetchingNextPage, next: query.fetchNextPage }
}

export function useThreadPosts(board: string, slug: string) {
  const query = useInfiniteQuery({
    queryKey: boardKeys.thread(board, slug),
    queryFn: ({ pageParam }) => getThread(board, slug, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, lastParam) => (last.thread.hasMoreAfter ? (last.thread.posts.at(-1)?.id ?? lastParam) : undefined),
    retry: retryUnlessMissing,
    enabled: !!board && !!slug
  })
  const pages = query.data?.pages ?? []
  const last = pages.at(-1)
  return {
    thread: last ? { ...last.thread, posts: pages.flatMap((page) => page.thread.posts) } : null,
    missing: isMissing(query.error),
    more: query.hasNextPage && !query.isFetching,
    loadMore: query.fetchNextPage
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

export function addPost(board: string, slug: string, post: Post) {
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(board, slug), (data) => {
    const last = data?.pages.at(-1)
    if (!data || !last || last.thread.hasMoreAfter) return data
    if (data.pages.some((page) => page.thread.posts.some((item) => item.id === post.id))) return data
    return { ...data, pages: [...data.pages.slice(0, -1), { ...last, thread: { ...last.thread, posts: [...last.thread.posts, post] } }] }
  })
}

function patchThread(board: string, slug: string, patch: (pages: GetThreadResponse[]) => GetThreadResponse[]) {
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(board, slug), (data) => (data ? { ...data, pages: patch(data.pages) } : data))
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
  void queryClient.invalidateQueries({ queryKey: boardKeys.threads(frame.board) })
  void queryClient.invalidateQueries({ queryKey: boardKeys.boards })
  return frame
}

function threadFrame(board: string, slug: string, frame: ServerFrame) {
  if (frame.type === 'board_post' && frame.board === board && frame.slug === slug) {
    addPost(board, slug, frame.post)
    patchThread(board, slug, (pages) => pages.map((page) => ({ ...page, thread: { ...page.thread, closed: frame.closed } })))
  }
  if (frame.type === 'board_post_removed' && frame.board === board && frame.slug === slug) {
    patchThread(board, slug, (pages) => pages.map((page) => ({ ...page, thread: { ...page.thread, posts: page.thread.posts.filter((post) => post.id !== frame.postId) } })))
  }
  if (frame.type === 'board_thread_state' && frame.board === board && frame.slug === slug) {
    const { archived, closed } = frame
    patchThread(board, slug, (pages) => pages.map((page) => ({ ...page, thread: { ...page.thread, archived, closed } })))
    void queryClient.invalidateQueries({ queryKey: boardKeys.threads(board) })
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
