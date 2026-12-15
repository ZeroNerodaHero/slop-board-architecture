import { RiPauseLine, RiPlayLine } from '@remixicon/react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardStore, useFeed } from '@/app/board/store'
import { getBoards } from '@/contracts/get-boards'
import { buttonClassName } from '@/shared-components/Button'
import { OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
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

export function FeedPause() {
  useFeed()
  const paused = boardStore.paused()
  const queued = boardStore.queued()
  return (
    <span className="flex items-center gap-2">
      <span className={cn('w-14 text-xs font-semibold tabular-nums text-primaryBlue', queued > 0 ? '' : 'invisible')}>{queued} new</span>
      <button
        type="button"
        aria-pressed={paused}
        onClick={() => {
          const next = !boardStore.paused()
          boardStore.setPaused(next)
          if (!next) boardStore.flush()
        }}
        className={buttonClassName('secondary', 'w-24 px-2 py-1 text-sm', 'sm')}
      >
        {paused ? <RiPlayLine aria-hidden size={14} /> : <RiPauseLine aria-hidden size={14} />}
        {paused ? 'resume' : 'pause'}
      </button>
    </span>
  )
}

export function LiveFeed() {
  const posts = useFeed()
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const height = useRef(0)
  const [hoverImage, setHoverImage] = useState<{ src: string; alt: string; x: number; y: number } | null>(null)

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
  }, [posts])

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
          {posts.map((post) => (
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
                  <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-background">
                    <img
                      src={post.image.src}
                      alt={post.image.alt}
                      width={post.image.w}
                      height={post.image.h}
                      className="h-full w-full object-cover"
                      onPointerEnter={(e) => {
                        if (e.pointerType === 'touch' || !post.image) return
                        setHoverImage({ src: post.image.src, alt: post.image.alt, x: e.clientX, y: e.clientY })
                      }}
                      onPointerLeave={() => setHoverImage(null)}
                    />
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {hoverImage && (
        <span className="pointer-events-none fixed z-[60] overflow-hidden rounded-card border border-primaryStroke bg-background" style={{ left: Math.min(hoverImage.x + 12, window.innerWidth - 280), top: Math.max(8, hoverImage.y - 160) }}>
          <img src={hoverImage.src} alt={hoverImage.alt} className="h-40 w-64 object-cover" />
        </span>
      )}
    </div>
  )
}

const MOCK_NEWS = [
  { slug: 'boards', title: 'boards are open', href: '/board/meta', at: '2026-12-14T12:00:00Z' },
  { slug: 'meta', title: 'meta stays up', href: '/board/meta', at: '2026-12-13T12:00:00Z' },
  { slug: 'groups', title: 'groups stay', href: '/groups', at: '2026-12-12T12:00:00Z' }
]

function newsDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toLowerCase()
}

export function SiteNews() {
  const query = useQuery({
    queryKey: ['blog-posts'],
    retry: false,
    queryFn: async () => {
      const res = await fetch('/blog-api/api/posts')
      if (!res.ok) throw new Error('news')
      return (await res.json()) as { slug: string; title: string; published_at: string | null }[]
    }
  })
  const live = query.data?.map((post) => ({
    slug: post.slug,
    title: post.title,
    href: `https://blog.nodentity.xyz/${post.slug}`,
    at: post.published_at ?? '',
    external: true
  }))
  const items = live && live.length > 0 ? live : MOCK_NEWS.map((item) => ({ ...item, external: false }))
  return (
    <section aria-labelledby="home-news-title" className="mt-2 h-28 shrink-0 overflow-hidden">
      <h2 className="flex h-8 items-center">
        <span id="home-news-title" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-base')}>
          site news
        </span>
      </h2>
      <ul className="flex flex-col">
        {items.slice(0, 4).map((item) => (
          <li key={item.slug} className="flex h-6 items-baseline gap-3">
            {item.external ? (
              <a href={item.href} className="min-w-0 flex-1 truncate rounded-control border border-transparent px-1 text-sm hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                {item.title}
              </a>
            ) : (
              <Link to={item.href} className="min-w-0 flex-1 truncate rounded-control border border-transparent px-1 text-sm hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                {item.title}
              </Link>
            )}
            <time dateTime={item.at} className="shrink-0 text-xs text-textTertiary">
              {newsDate(item.at)}
            </time>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function MockToggle() {
  return (
    <span className="pointer-events-none fixed bottom-2 right-2 z-30 rounded-control border border-primaryStroke bg-backgroundSecondary px-2 py-0.5 text-[10px] font-semibold text-textTertiary">
      boards mock
    </span>
  )
}
