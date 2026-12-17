import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

import { boardKeys, useFeedEvents } from '@/app/board/data'
import { prependFeed } from '@/app/board/patch'
import { getFeed, type GetFeedResponse } from '@/contracts/get-feed'
import type { FeedPost } from '@/contracts/model'
import { queryClient } from '@/infra/query-client'

const FEED_MAX = 72

let hover = false
let away = false
let queued: FeedPost[] = []
const listeners = new Set<() => void>()

function held(): boolean {
  return hover || away
}

function prepend(posts: FeedPost[]) {
  queryClient.setQueryData<GetFeedResponse>(boardKeys.feed, (data) => prependFeed(data, posts, FEED_MAX))
}

function hold(next: { hover?: boolean; away?: boolean }) {
  const was = held()
  hover = next.hover ?? hover
  away = next.away ?? away
  if (was === held()) return
  if (!held() && queued.length > 0) {
    prepend(queued)
    queued = []
  }
  listeners.forEach((fn) => fn())
}

export function setFeedHover(on: boolean) {
  hold({ hover: on })
}

export function setFeedAway(on: boolean) {
  hold({ away: on })
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useFeedHeld(): boolean {
  return useSyncExternalStore(subscribe, held, () => false)
}

export function useFeedPosts(): FeedPost[] {
  return useQuery({ queryKey: boardKeys.feed, queryFn: getFeed }).data?.posts ?? []
}

export function useHeldFeed() {
  useFeedEvents((post) => {
    if (held()) queued = [post, ...queued]
    else prepend([post])
  })
}
