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

export type ThreadPages = InfiniteData<GetThreadResponse, number | null>

export const boardKeys = {
  boards: ['boards'] as const,
  threads: (board: string) => ['board', board, 'threads'] as const,
  archive: (board: string) => ['board', board, 'archive'] as const,
  thread: (board: string, slug: string) => ['board', board, 'thread', slug] as const,
  mine: (board: string, slug: string) => ['board', board, 'mine', slug] as const,
  asks: ['board-asks'] as const
}

export function boardColor(hue: number): string {
  const s = 0.55
  const l = 0.62
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + hue / 30) % 12
    return Math.round((l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)) * 255)
  }
  return `rgb(${f(0)} ${f(8)} ${f(4)})`
}

export function useBoards() {
  return useQuery({ queryKey: boardKeys.boards, queryFn: getBoards })
}

export function useBoard(slug: string) {
  const query = useBoards()
  return { board: query.data?.boards.find((item) => item.slug === slug) ?? null, loading: query.isPending }
}

async function everyThread(board: string): Promise<ThreadCard[]> {
  const cards: ThreadCard[] = []
  let cursor: string | null = null
  do {
    const page: GetThreadsResponse = await getThreads(board, cursor)
    cards.push(...page.threads)
    cursor = page.next
  } while (cursor)
  return cards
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
    queryFn: ({ pageParam }) => getThread(board, slug, pageParam === null ? null : { before: pageParam }),
    initialPageParam: null as number | null,
    getNextPageParam: () => undefined,
    getPreviousPageParam: (first) => (first.thread.hasMoreBefore ? (first.thread.posts[0]?.id ?? undefined) : undefined),
    enabled: !!board && !!slug
  })
  const pages = query.data?.pages ?? []
  const last = pages[pages.length - 1]
  return {
    thread: last ? { ...last.thread, posts: pages.flatMap((page) => page.thread.posts) } : null,
    missing: query.error instanceof ApiError && query.error.status === 404,
    older: query.hasPreviousPage && !query.isFetchingPreviousPage,
    loadOlder: query.fetchPreviousPage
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
    if (!data) return data
    if (data.pages.some((page) => page.thread.posts.some((item) => item.id === post.id))) return data
    const pages = data.pages.slice()
    const last = pages[pages.length - 1]!
    pages[pages.length - 1] = { ...last, thread: { ...last.thread, posts: [...last.thread.posts, post] } }
    return { ...data, pages }
  })
}

function patchThread(board: string, slug: string, patch: (pages: GetThreadResponse[]) => GetThreadResponse[]) {
  queryClient.setQueryData<ThreadPages>(boardKeys.thread(board, slug), (data) => (data ? { ...data, pages: patch(data.pages) } : data))
}

function onBoardFrame(topic: string, take: (frame: ServerFrame) => void): () => void {
  const release = holdTopic(topic)
  const off = onEvents((frame) => {
    if (frame.type === 'link' && frame.phase === 'open') {
      void queryClient.invalidateQueries({ queryKey: ['board'] })
      return
    }
    if (frame.type !== 'link') take(frame)
  })
  return () => {
    off()
    release()
  }
}

export function useFeedEvents(take: (post: FeedPost) => void = () => undefined) {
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
        latest.current(frame)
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
        patchThread(board, slug, (pages) => pages.map((page) => ({ ...page, thread: { ...page.thread, closed: frame.closed, sunk: frame.sunk } })))
      }
      if (frame.type === 'board_post_removed' && frame.board === board && frame.slug === slug) {
        patchThread(board, slug, (pages) => pages.map((page) => ({ ...page, thread: { ...page.thread, posts: page.thread.posts.filter((post) => post.id !== frame.postId) } })))
      }
      if (frame.type === 'board_thread_state' && frame.board === board && frame.slug === slug) {
        const { archived, closed, sunk, sticky } = frame
        patchThread(board, slug, (pages) => pages.map((page) => ({ ...page, thread: { ...page.thread, archived, closed, sunk, sticky } })))
        void queryClient.invalidateQueries({ queryKey: boardKeys.threads(board) })
      }
    })
  }, [board, slug])
}
