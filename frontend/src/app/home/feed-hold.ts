import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

import { boardKeys, FRAMED, useFeedEvents } from '@/app/board/data'
import { prependFeed } from '@/app/board/patch'
import { getFeed, type GetFeedResponse } from '@/contracts/get-feed'
import type { FeedPost } from '@/contracts/model'
import { queryClient } from '@/infra/query-client'

const FEED_MAX = 72
const NO_POSTS: FeedPost[] = []

let hover = false
let queued: FeedPost[] = []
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

export function useFeedPosts(): FeedPost[] {
  return useQuery({ queryKey: boardKeys.feed, queryFn: getFeed, ...FRAMED }).data?.posts ?? NO_POSTS
}

export function useHeldFeed() {
  useFeedEvents(
    (post) => {
      if (hover) queued = [post, ...queued]
      else prepend([post])
    },
    (postId) => {
      queued = queued.filter((post) => post.postId !== postId)
    }
  )
}
