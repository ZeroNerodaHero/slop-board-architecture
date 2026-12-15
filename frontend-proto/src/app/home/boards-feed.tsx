import { RiPauseLine, RiPlayLine } from '@remixicon/react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardStore, useFeed, usePaused } from '@/app/board/store'
import { kept, useFilters } from '@/app/board/prefs'
import { ROW_H } from '@/app/home/fit-rows'
import { getBoards } from '@/contracts/get-boards'
import { getSiteNews } from '@/contracts/get-site-news'
import { boxStyle } from '@/infra/picture-size'
import { ExternalLink } from '@/shared-components/ExternalLink'
import { MediaBox } from '@/shared-components/MediaBox'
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
        <span id="home-boards-title" className={cn(SECTION_TITLE, OFFLINE_LINE)}>
          boards
        </span>
      </h2>
      <ul className="grid grid-cols-4 gap-1.5">
        {boards.map((board) => (
          <li key={board.slug} className="min-w-0">
            <Link to={`/board/${board.slug}`} className={TILE} style={{ backgroundColor: `hsl(${board.hue} 42% 28%)` }}>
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
    <Tooltip content={paused ? 'resume' : 'pause'}>
      <button
        id="live-title"
        type="button"
        aria-pressed={paused}
        onClick={() => {
          const next = !boardStore.paused()
          boardStore.setPaused(next)
          if (!next) boardStore.flush()
        }}
        className={cn(
          SECTION_TITLE,
          'group rounded-control bubble:before:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue',
          paused ? OFFLINE_LINE : LIVE_LINE
        )}
      >
        <span aria-hidden className="relative hidden h-4 w-4 shrink-0 bubble:inline-block">
          {paused ? (
            <RiPlayLine size={14} className="absolute left-px top-px text-textTertiary" />
          ) : (
            <>
              <span className="absolute left-1 top-1 h-2 w-2 rounded-control bg-increase group-hover:hidden" />
              <RiPauseLine size={14} className="absolute left-px top-px hidden text-increase group-hover:block" />
            </>
          )}
        </span>
        new posts
      </button>
    </Tooltip>
  )
}

export function LiveFeed() {
  const posts = useFeed()
  const { filters } = useFilters()
  const shown = posts.filter((post) => kept(filters, post.board, `${post.subject} ${post.text} ${post.quote ?? ''}`))
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const height = useRef(0)
  const [hoverImage, setHoverImage] = useState<{ src: string; alt: string; w: number; h: number; x: number; y: number } | null>(null)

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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        id="home-feed"
        ref={box}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        onScroll={() => {
          const el = box.current
          if (el) stick.current = el.scrollTop < 8
        }}
        onPointerEnter={() => boardStore.setHover(true)}
        onPointerLeave={() => boardStore.setHover(false)}
      >
        <ul className="flex flex-col gap-2">
          {shown.map((post) => (
            <li key={post.postId}>
              <Link
                to={`/board/${post.board}/${post.slug}#p${post.postId}`}
                className="flex gap-2 rounded-card border border-primaryStroke bg-backgroundSecondary p-2 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2 text-xs">
                    <span className="font-semibold text-primaryBlue">/{post.board}/</span>
                    <span className={cn('min-w-0 flex-1 truncate', post.kind === 'thread' ? 'font-semibold text-textPrimary' : 'text-textTertiary')}>{post.subject}</span>
                    <Tooltip content={new Date(post.at).toLocaleString()}>
                      <time dateTime={new Date(post.at).toISOString()} className="shrink-0 text-textTertiary">
                        {ago(new Date(post.at).toISOString(), Date.now())}
                      </time>
                    </Tooltip>
                  </span>
                  {post.quote && <span className="mt-1 block truncate text-xs text-textTertiary">{post.quote}</span>}
                  <span className="mt-0.5 line-clamp-2 block text-sm text-textPrimary">{post.text}</span>
                </span>
                {post.image && (
                  <span
                    className="relative shrink-0"
                    onPointerEnter={(e) => {
                      if (e.pointerType === 'touch' || !post.image) return
                      setHoverImage({ src: post.image.src, alt: post.image.alt, w: post.image.w, h: post.image.h, x: e.clientX, y: e.clientY })
                    }}
                    onPointerLeave={() => setHoverImage(null)}
                  >
                    <MediaBox src={post.image.src} alt={post.image.alt} size={[post.image.w, post.image.h]} max={[72, 48]} className="rounded-card border border-primaryStroke" />
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {hoverImage && (
        <span
          className="pointer-events-none fixed z-[60] overflow-hidden rounded-card border border-primaryStroke bg-background"
          style={{ left: Math.min(hoverImage.x + 12, window.innerWidth - 300), top: Math.max(8, hoverImage.y - 180) }}
        >
          <img
            src={hoverImage.src}
            alt={hoverImage.alt}
            width={hoverImage.w}
            height={hoverImage.h}
            style={boxStyle({ size: [hoverImage.w, hoverImage.h], max: [280, 200] })}
            className="block object-cover"
          />
        </span>
      )}
    </div>
  )
}

const ROW_GAP = 6
const DESK_H = 4 * ROW_H + 3 * ROW_GAP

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

function newsDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toLowerCase()
}

function plain(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

const ROW_LINK =
  'block rounded-control border border-transparent px-1 outline-none hover:border-primaryBlue focus-visible:border-primaryBlue'

export function SiteNews() {
  const news = getSiteNews()
  const query = useQuery({
    queryKey: ['blog-posts'],
    retry: false,
    queryFn: async () => {
      const res = await fetch('/blog-api/api/posts')
      if (!res.ok) throw new Error('blog')
      return (await res.json()) as BlogPost[]
    }
  })
  const live = query.data?.map((post) => ({
    slug: post.slug,
    title: post.title,
    excerpt: post.description.trim() || plain(post.body_html),
    at: post.published_at ?? ''
  }))
  const posts = live && live.length > 0 ? live : MOCK_BLOG
  return (
    <div className="mt-2 grid shrink-0 grid-cols-2 gap-4" style={{ height: DESK_H }}>
      <section aria-labelledby="home-news-title" className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <h2 className="flex h-10 shrink-0 items-center">
          <span id="home-news-title" className={cn(SECTION_TITLE, OFFLINE_LINE)}>
            site news
          </span>
        </h2>
        <ul className="flex min-h-0 flex-col">
          {news.map((item) => (
            <li key={item.id} className="flex h-7 items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
              <time dateTime={item.created_at} className="shrink-0 text-xs text-textTertiary">
                {newsDate(item.created_at)}
              </time>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="home-blog-title" className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <h2 className="flex h-10 shrink-0 items-center">
          <span id="home-blog-title" className={cn(SECTION_TITLE, OFFLINE_LINE)}>
            blog
          </span>
        </h2>
        <ul className="flex min-h-0 flex-col gap-1 overflow-hidden">
          {posts.map((post) => (
            <li key={post.slug}>
              <ExternalLink href={`https://blog.nodentity.xyz/${post.slug}`} className={ROW_LINK}>
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{post.title}</span>
                  <time dateTime={post.at} className="shrink-0 text-xs text-textTertiary">
                    {newsDate(post.at)}
                  </time>
                </span>
                {post.excerpt ? <span className="line-clamp-1 text-xs text-textTertiary">{post.excerpt}</span> : null}
              </ExternalLink>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

export function MockToggle() {
  return (
    <span className="pointer-events-none fixed bottom-2 right-2 z-30 rounded-control border border-primaryStroke bg-backgroundSecondary px-2 py-0.5 text-[10px] font-semibold text-textTertiary">
      boards mock
    </span>
  )
}
