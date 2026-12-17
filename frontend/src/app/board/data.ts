import { type InfiniteData, useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useEffect, useRef } from 'react'

import { getAsks } from '@/contracts/ask'
import { getBoards } from '@/contracts/get-boards'
import { type GetThreadResponse, getMine, getThread } from '@/contracts/get-thread'
import { getArchive, getThreads, type GetThreadsResponse } from '@/contracts/get-threads'
import type { FeedPost, Post, ThreadCard } from '@/contracts/model'
import { ApiError } from '@/infra/api'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { holdTopic, onEvents } from '@/infra/events'
import type { ServerFrame } from '@/infra/frames'
import { queryClient } from '@/infra/query-client'

interface PostsPage extends GetThreadResponse {
  oldest: number | null
}

type ThreadPages = InfiniteData<PostsPage, number | null>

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

function retryUnlessMissing(_count: number, err: unknown): boolean {
  return !isMissing(err)
}

export function useBoards() {
  return useQuery({ queryKey: boardKeys.boards, queryFn: getBoards, retry: retryUnlessMissing })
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

export function useEveryBoardThreads(boards: readonly string[]): Map<string, ThreadCard[]> {
  const results = useQueries({ queries: boards.map(threadsQuery) })
  return new Map(boards.map((board, i) => [board, results[i]?.data ?? []]))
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
    queryFn: async ({ pageParam }): Promise<PostsPage> => {
      const page = await getThread(board, slug, pageParam)
      return { ...page, oldest: page.thread.posts[0]?.id ?? pageParam }
    },
    initialPageParam: null as number | null,
    getNextPageParam: (last) => (last.thread.hasMoreBefore && last.oldest !== null ? last.oldest : undefined),
    retry: retryUnlessMissing,
    enabled: !!board && !!slug
  })
  const pages = query.data?.pages ?? []
  const newest = pages[0]
  return {
    thread: newest ? { ...newest.thread, posts: [...pages].reverse().flatMap((page) => page.thread.posts) } : null,
    missing: isMissing(query.error),
    older: query.hasNextPage && !query.isFetchingNextPage,
    loadOlder: query.fetchNextPage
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
    const newest = data?.pages[0]
    if (!data || !newest) return data
    if (data.pages.some((page) => page.thread.posts.some((item) => item.id === post.id))) return data
    return { ...data, pages: [{ ...newest, thread: { ...newest.thread, posts: [...newest.thread.posts, post] } }, ...data.pages.slice(1)] }
  })
}

function patchThread(board: string, slug: string, patch: (pages: PostsPage[]) => PostsPage[]) {
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(board, slug), (data) => (data ? { ...data, pages: patch(data.pages) } : data))
}

function onBoardFrame(topic: string, take: (frame: ServerFrame) => void): () => void {
  const release = holdTopic(topic)
  const off = onEvents((frame) => {
    if (frame.type === 'link' && frame.phase === 'open') {
      for (const queryKey of [boardKeys.boards, boardKeys.board, boardKeys.filters]) void queryClient.invalidateQueries({ queryKey })
      return
    }
    if (frame.type !== 'link') take(frame)
  })
  return () => {
    off()
    release()
  }
}

export function useFeedEvents(take?: (post: FeedPost) => void) {
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })
  useEffect(
    () =>
      onBoardFrame('board:feed', (frame) => {
        if (frame.type !== 'board_feed') return
        void queryClient.invalidateQueries({ queryKey: boardKeys.threads(frame.board) })
        void queryClient.invalidateQueries({ queryKey: boardKeys.boards })
        latest.current?.(frame)
      }),
    []
  )
}

export function useThreadEvents(board: string, slug: string) {
  useEffect(() => {
    if (!board || !slug) return
    return onBoardFrame(`board:${board}:${slug}`, (frame) => {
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
    })
  }, [board, slug])
}
