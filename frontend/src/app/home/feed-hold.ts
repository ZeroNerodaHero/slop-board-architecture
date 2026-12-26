import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

import { boardKeys, COMES_BACK, FEED_MAX, FRAMED, loadFeed, useFeedEvents } from '@/app/board/data'
import { prependFeed } from '@/app/board/patch'
import type { GetFeedResponse } from '@/contracts/get-feed'
import type { FeedPost } from '@/contracts/model'
import { useFirstLoad } from '@/infra/first-load'
import { queryClient } from '@/infra/query-client'

const NO_POSTS: FeedPost[] = []
const WAITING_MAX = FEED_MAX * 2

let hover = false
let queued: FeedPost[] = []
let reads = 0
const listeners = new Set<() => void>()

function held(): boolean {
  return hover
}

function prepend(posts: FeedPost[]) {
  queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, (data) => prependFeed(data, posts, FEED_MAX))
}

export function setFeedHover(on: boolean) {
  if (hover === on) return
  hover = on
  if (!hover && queued.length > 0) {
    prepend(queued)
    queued = []
  }
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useFeedHeld(): boolean {
  return useSyncExternalStore(subscribe, held, () => false)
}

async function readFeed(): Promise<GetFeedResponse> {
  const read = ++reads
  const data = await loadFeed(Math.max(0, ...queued.map((post) => post.postId)))
  if (read === reads && data !== queryClient.getQueryData(boardKeys.feed)) queued = []
  return data
}

const feedQuery = { queryKey: boardKeys.feed, meta: COMES_BACK, queryFn: readFeed, ...FRAMED }

export function useFeedPosts(): FeedPost[] {
  return useQuery(feedQuery).data?.posts ?? NO_POSTS
}

export function useFeedLoad() {
  const query = useQuery(feedQuery)
  const { failure, retry } = useFirstLoad(boardKeys.feed, query.refetch)
  return { posts: query.data?.posts, failed: !query.data && (!!failure || (query.isError && !query.isFetching)), retry: () => void retry() }
}

export function useHeldFeed() {
  useFeedEvents(
    (post) => {
      if (hover) queued = [post, ...queued.filter((held) => held.postId !== post.postId)].slice(0, WAITING_MAX)
      else prepend([post])
    },
    (postId) => {
      queued = queued.filter((post) => post.postId !== postId)
    }
  )
}
