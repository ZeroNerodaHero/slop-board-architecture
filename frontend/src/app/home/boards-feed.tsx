import { useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { boardStore, useFeed, usePaused } from '@/app/board/store'
import { kept, useFilters } from '@/app/board/prefs'
import { getBoards } from '@/contracts/get-boards'
import { getSiteNews } from '@/contracts/get-site-news'
import { ExternalLink } from '@/shared-components/ExternalLink'
import { LIVE_LINE, OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

const TILE =
  'flex aspect-square items-center justify-center rounded-card border border-primaryStroke px-1 text-center text-sm font-semibold text-textPrimary outline-none hover:border-primaryBlue focus-visible:border-primaryBlue'

export function BoardsList() {
  const boards = getBoards().boards
  return (
    <section aria-labelledby="home-boards-title" className="shrink-0">
      <h2 className="sticky top-[var(--banner-h,0px)] z-30 flex h-16 w-fit items-center max-md:static">
        <Link id="home-boards-title" to="/board" className={cn(SECTION_TITLE, OFFLINE_LINE, 'rounded-control text-sm outline-none hover:border-textPrimary focus-visible:border-textPrimary')}>
          boards
        </Link>
      </h2>
      <ul className="grid grid-cols-4 gap-1.5">
        {boards.map((board) => (
          <li key={board.slug} className="min-w-0">
            <Link to={`/board/${board.slug}`} className={cn(TILE, 'bg-backgroundTertiary')}>
              <span className="truncate">/{board.title}/</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function LivePill() {
  const paused = usePaused()
  return (
    <span id="live-title" className={cn(SECTION_TITLE, 'bubble:before:hidden text-sm', paused ? 'border-decrease bubble:before:bg-decrease' : LIVE_LINE)}>
      <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-control', paused ? 'bg-decrease' : 'bg-increase')} />
      new posts
    </span>
  )
}

export function LiveFeed({ limit }: { limit?: number } = {}) {
  const posts = useFeed()
  const now = useNow()
  const { filters } = useFilters()
  const matched = posts.filter((post) => kept(filters, post.board, `${post.subject} ${post.text} ${post.quote ?? ''}`))
  const shown = limit ? matched.slice(0, limit) : matched
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const height = useRef(0)
  const [fitH, setFitH] = useState<number | null>(null)

  useEffect(() => {
    const id = window.setInterval(() => boardStore.tick(), 7000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const next = el.scrollHeight
    const prev = height.current
    if (prev && !stick.current) el.scrollTop += next - prev
    height.current = el.scrollHeight
  }, [shown])

  useLayoutEffect(() => {
    if (limit) return
    const el = box.current
    const parent = el?.parentElement
    if (!el || !parent) return
    const fit = () => {
      const available = parent.clientHeight
      const items = [...el.querySelectorAll(':scope > ul > li')]
      let used = 0
      for (const item of items) {
        const h = (item as HTMLElement).offsetHeight
        if (used + h > available) break
        used += h
      }
      const next = used > 0 ? used : null
      setFitH((was) => (was === next ? was : next))
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(parent)
    return () => watch.disconnect()
  }, [shown, limit])

  return (
    <div className={cn('flex min-h-0 flex-col', limit ? '' : 'h-full')}>
      <div
        id="home-feed"
        ref={box}
        style={fitH ? { height: fitH } : undefined}
        className="min-h-0 overflow-y-auto overflow-x-hidden"
        onScroll={() => {
          const el = box.current
          if (!el) return
          const atTop = el.scrollTop < 8
          stick.current = atTop
          if (window.matchMedia('(hover: none)').matches) boardStore.setAway(!atTop)
        }}
        onPointerEnter={(e) => {
          if (e.pointerType === 'touch') return
          boardStore.setHover(true)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'touch') return
          boardStore.setHover(false)
        }}
      >
        <ul className="flex flex-col">
          {shown.map((post) => (
            <li key={post.postId} className="border-b border-primaryStroke last:border-b-0">
              <Link
                to={`/board/${post.board}/${post.slug}#p${post.postId}`}
                className="flex min-h-[4.5rem] items-center gap-2 rounded-card px-2 py-2 outline-none hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2 text-xs">
                    <span className="font-semibold text-primaryBlue">/{post.board}/</span>
                    <span className={cn('min-w-0 flex-1 truncate', post.kind === 'thread' ? 'font-semibold text-textPrimary' : 'text-textTertiary')}>{post.subject}</span>
                    <Tooltip content={new Date(post.at).toLocaleString()}>
                      <time dateTime={new Date(post.at).toISOString()} className="shrink-0 text-textTertiary">
                        {ago(new Date(post.at).toISOString(), now)}
                      </time>
                    </Tooltip>
                  </span>
                  {post.quote && <span className="mt-1 block truncate text-xs text-textTertiary">{post.quote}</span>}
                  <span className="mt-0.5 line-clamp-2 text-sm text-textPrimary">{post.text}</span>
                </span>
                {post.image && (
                  <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-background">
                    <img src={post.image.src} alt={post.image.alt} width={post.image.w} height={post.image.h} className="h-full w-full object-cover" />
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

const MOCK_BLOG = [
  { slug: 'clone', title: 'im basically building a gay discord clone', excerpt: '', at: '2026-12-15T00:00:00Z' },
  { slug: 'doing', title: 'what am i doing', excerpt: '', at: '2026-12-15T00:00:00Z' }
]

interface BlogPost {
  slug: string
  title: string
  description: string
  body_html: string
  published_at: string | null
}

function newsDate(iso: string, now: number): string {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return ''
  return ago(iso, now)
}

function plain(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

const ROW_LINK =
  'block rounded-control border border-transparent px-1 outline-none hover:border-primaryBlue focus-visible:border-primaryBlue'
const MORE =
  'mb-1 ml-auto shrink-0 rounded-control text-xs text-primaryBlue underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

export function SiteNews({ live = false }: { live?: boolean } = {}) {
  const now = useNow()
  const news = getSiteNews()
  const query = useQuery({
    queryKey: ['blog-posts'],
    retry: false,
    enabled: !live,
    queryFn: async () => {
      const res = await fetch('/blog-api/api/posts')
      if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error('blog')
      return (await res.json()) as BlogPost[]
    }
  })
  const blog = query.data?.map((post) => ({
    slug: post.slug,
    title: post.title,
    excerpt: post.description.trim() || plain(post.body_html),
    at: post.published_at ?? ''
  }))
  const posts = (blog && blog.length > 0 ? blog : MOCK_BLOG).slice(0, 3)
  const headlines = news.slice(0, 3)
  const pane = live ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'flex min-h-0 min-w-0 flex-col'
  return (
    <div className={live ? 'flex shrink-0 flex-col gap-6 md:flex-row' : 'mt-1 grid shrink-0 grid-cols-2 gap-4 max-md:grid-cols-1'}>
      <section aria-labelledby="home-news-title" className={pane}>
        <h2 className="flex items-end">
          <span id="home-news-title" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-sm')}>
            site news
          </span>
          <Link to="/news" className={MORE}>
            more
          </Link>
        </h2>
        <ul className="mt-1 flex flex-col">
          {headlines.map((item) => (
            <li key={item.id} className="flex h-6 items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
              <time dateTime={item.created_at} className="shrink-0 text-xs text-textTertiary">
                {newsDate(item.created_at, now)}
              </time>
            </li>
          ))}
        </ul>
      </section>
      {live ? (
        <section aria-labelledby="live-title" className={pane}>
          <h2 className="flex items-end">
            <LivePill />
          </h2>
          <LiveFeed limit={3} />
        </section>
      ) : (
      <section aria-labelledby="home-blog-title" className="flex min-h-0 min-w-0 flex-col">
        <h2 className="flex items-end">
          <span id="home-blog-title" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-sm')}>
            blog
          </span>
          <ExternalLink href="https://blog.nodentity.xyz" className={MORE}>
            more
          </ExternalLink>
        </h2>
        <ul className="mt-1 flex flex-col">
          {posts.map((post) => (
            <li key={post.slug}>
              <ExternalLink href={`https://blog.nodentity.xyz/${post.slug}`} className={ROW_LINK}>
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{post.title}</span>
                  <time dateTime={post.at} className="shrink-0 text-xs text-textTertiary">
                    {newsDate(post.at, now)}
                  </time>
                </span>
                {post.excerpt ? <span className="line-clamp-1 text-xs text-textTertiary">{post.excerpt}</span> : null}
              </ExternalLink>
            </li>
          ))}
        </ul>
      </section>
      )}
    </div>
  )
}

