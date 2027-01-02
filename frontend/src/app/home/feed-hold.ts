import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

import { boardKeys, COMES_BACK, FEED_MAX, FRAMED, keepInGallery, loadFeed, useFeedEvents } from '@/app/board/data'
import { feedCopy } from '@/app/board/last-lists'
import { prependFeed } from '@/app/board/patch'
import type { GetFeedResponse } from '@/contracts/get-feed'
import type { FeedPost } from '@/contracts/model'
import { useFirstLoad } from '@/infra/first-load'
import { useLastCopy } from '@/infra/last-copy'
import { queryClient, TAB_LONG } from '@/infra/query-client'

const NO_POSTS: FeedPost[] = []
const WAITING_MAX = FEED_MAX * 2

let hover = false
let queued: FeedPost[] = []
let reads = 0
const listeners = new Set<() => void>()

function held(): boolean {
  return hover
}

function newestOf(posts: readonly FeedPost[]): number {
  return Math.max(0, ...posts.map((post) => post.postId))
}

function prepend(posts: FeedPost[]) {
  keepInGallery(posts)
  const put = (data: GetFeedResponse | undefined) => prependFeed(data, posts, FEED_MAX)
  queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, put)
  feedCopy.patch(put)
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
  const data = await loadFeed(newestOf(queued))
  const shown = queryClient.getQueryData<GetFeedResponse>(boardKeys.feed) ?? feedCopy.read()
  if (read !== reads || data === shown) return data
  const top = hover && shown?.posts.length ? newestOf(shown.posts) : Infinity
  queued = data.posts.filter((post) => post.postId > top)
  return queued.length > 0 ? { ...data, posts: data.posts.filter((post) => post.postId <= top) } : data
}

const feedQuery = { queryKey: boardKeys.feed, meta: COMES_BACK, queryFn: readFeed, ...FRAMED, ...TAB_LONG }

export function useFeedPosts(): FeedPost[] {
  const last = useLastCopy(feedCopy)
  return (useQuery(feedQuery).data ?? last)?.posts ?? NO_POSTS
}

export function useFeedLoad() {
  const last = useLastCopy(feedCopy)
  const query = useQuery(feedQuery)
  const { failure, retry } = useFirstLoad(boardKeys.feed, query.refetch)
  const data = query.data ?? last
  return { posts: data?.posts, failed: !data && (!!failure || (query.isError && !query.isFetching)), retry: () => void retry() }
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
