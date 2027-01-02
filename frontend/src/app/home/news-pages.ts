import { useQuery } from '@tanstack/react-query'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { useSiteNews } from '@/app/home/boards-feed'
import { findNews } from '@/app/home/news-slug'
import { type GetSiteNewsResponse, getNewsTitles, getOlderNews, NEWS_MOST, type SiteNewsPost, type SiteNewsTitle } from '@/contracts/get-site-news'
import { Stay } from '@/infra/ask-beside'
import { answered } from '@/infra/last-copy'
import { useIsMobile } from '@/infra/mobile'
import { queryClient } from '@/infra/query-client'
import { olderThan } from '@/infra/tab-return'

const KEEP_MS = 60_000
const lately = olderThan(KEEP_MS)
const NO_TITLES: SiteNewsTitle[] = []

export interface NewsPages {
  posts: SiteNewsPost[]
  next: string | null
}

export function withFirst(held: NewsPages | null, first: NewsPages): NewsPages {
  const last = first.posts.at(-1)
  const at = held && last && first.next !== null ? held.posts.findIndex((post) => post.id === last.id) : -1
  if (!held || at < 0) return first
  const here = new Set(first.posts.map((post) => post.id))
  return { posts: [...first.posts, ...held.posts.slice(at + 1).filter((post) => !here.has(post.id))], next: held.next }
}

export function withOlder(held: NewsPages, page: GetSiteNewsResponse, before: string): NewsPages {
  if (held.next !== before) return held
  const here = new Set(held.posts.map((post) => post.id))
  return { posts: [...held.posts, ...page.posts.filter((post) => !here.has(post.id))], next: page.next ?? null }
}

export function railRows({ posts, next }: NewsPages, titles: readonly SiteNewsTitle[]): SiteNewsTitle[] {
  const last = posts.at(-1)
  if (!last || next === null) return posts
  const here = new Set(posts.map((post) => post.id))
  return [...posts, ...titles.filter((row) => !here.has(row.id) && row.publishedAt <= last.publishedAt)]
}

export const isGone = ({ at, posts }: GetSiteNewsResponse): boolean => !at || (posts.length < NEWS_MOST && !posts.some((post) => post.id === at))

const PAGES_KEY = ['site-news-pages']

function keptPages(): NewsPages | null {
  const kept = answered<NewsPages>(PAGES_KEY)
  return kept && Date.now() - kept.at < KEEP_MS ? kept.data : null
}

export function useNewsPages(named: string) {
  const phone = useIsMobile()
  const news = useSiteNews(lately)
  const [held, setHeld] = useState(keptPages)
  const pages = useMemo(() => withFirst(held, { posts: news.posts, next: news.next }), [held, news.posts, news.next])
  const [asking, setAsking] = useState(false)
  const [missedFor, setMissedFor] = useState<string | null>(null)
  const [gone, setGone] = useState<string | null>(null)
  const latest = useRef(pages)
  const here = useRef(true)
  const asked = useRef<Stay | null>(null)
  const { posts, next } = pages
  const missed = missedFor === named
  const ready = !news.loading && !news.failed
  const seeking = ready && named !== '' && next !== null && gone !== named && !findNews(posts, named)

  useLayoutEffect(() => {
    latest.current = pages
  }, [pages])
  useLayoutEffect(() => {
    here.current = true
    return () => {
      here.current = false
      if (asked.current?.late) asked.current.end()
    }
  }, [])

  const more = useCallback(async () => {
    const before = latest.current.next
    if (before === null || asked.current) return
    const name = seeking ? named : undefined
    const stay = new Stay(() => here.current)
    asked.current = stay
    setAsking(true)
    setMissedFor(null)
    try {
      const page = await getOlderNews(before, name, { beside: stay })
      const pages = withOlder(latest.current, page, before)
      queryClient.setQueryData(PAGES_KEY, pages)
      if (!here.current) return
      latest.current = pages
      setHeld(pages)
      if (name && isGone(page)) setGone(name)
    } catch {
      if (here.current) setMissedFor(named)
    } finally {
      asked.current = null
      if (here.current) setAsking(false)
    }
  }, [named, seeking])

  useLayoutEffect(() => {
    if (seeking && !asking && !missed) void more()
  }, [seeking, asking, missed, more])

  const titles = useQuery({ queryKey: ['site-news-titles'], queryFn: getNewsTitles, enabled: ready && next !== null && !phone, staleTime: KEEP_MS }).data ?? NO_TITLES
  const rows = useMemo(() => railRows(pages, titles), [pages, titles])

  return { ...news, posts, rows, next, seeking, asking, missed, more }
}
