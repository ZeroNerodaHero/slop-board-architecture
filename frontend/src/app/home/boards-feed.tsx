import { useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { useFilters } from '@/app/board/prefs'
import { setFeedAway, setFeedHover, useFeedHeld, useFeedPosts } from '@/app/home/feed-hold'
import { allows } from '@/contracts/board-filters'
import { getBlog } from '@/contracts/get-blog'
import { getSiteNews } from '@/contracts/get-site-news'
import type { FeedPost } from '@/contracts/model'
import { ExternalLink } from '@/shared-components/ExternalLink'
import { LIVE_LINE, OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

export function NewPill() {
  const paused = useFeedHeld()
  return (
    <span id="new-title" className={cn(SECTION_TITLE, 'bubble:before:hidden text-sm', paused ? 'border-decrease bubble:before:bg-decrease' : LIVE_LINE)}>
      <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-control', paused ? 'bg-decrease' : 'bg-increase')} />
      new posts
    </span>
  )
}

function quoteOf(post: FeedPost): string | null {
  const quoted = post.kind === 'reply' ? post.reply?.text.replace(/\s+/g, ' ').trim() : ''
  return quoted && quoted !== post.subject.replace(/\s+/g, ' ').trim() ? quoted : null
}

export function NewPosts({ limit }: { limit?: number } = {}) {
  const posts = useFeedPosts()
  const now = useNow()
  const { filters } = useFilters()
  const matched = posts.filter((post) => allows(filters, `${post.subject} ${post.text} ${quoteOf(post) ?? ''}`))
  const shown = limit ? matched.slice(0, limit) : matched
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const height = useRef(0)
  const [fitH, setFitH] = useState<number | null>(null)

  useEffect(
    () => () => {
      setFeedHover(false)
      setFeedAway(false)
    },
    []
  )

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
          if (window.matchMedia('(hover: none)').matches) setFeedAway(!atTop)
        }}
        onPointerEnter={(e) => {
          if (e.pointerType === 'touch') return
          setFeedHover(true)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'touch') return
          setFeedHover(false)
        }}
      >
        <ul className="flex flex-col">
          {shown.map((post) => {
            const quote = quoteOf(post)
            const image = post.images[0]
            return (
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
                    {quote && <span className="mt-1 block truncate text-xs text-textTertiary">{quote}</span>}
                    <span className="mt-0.5 line-clamp-2 text-sm text-textPrimary">{post.text}</span>
                  </span>
                  {image && (
                    <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-background">
                      <img src={image.src} alt={image.alt} className="h-full w-full object-cover" />
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

function newsDate(at: number | null, now: number): string {
  return at === null ? '' : ago(new Date(at).toISOString(), now)
}

const SLOTS = [0, 1, 2]

const ROW_LINK =
  'block rounded-control border border-transparent px-1 outline-none hover:border-primaryBlue focus-visible:border-primaryBlue'
const MORE =
  'mb-1 ml-auto shrink-0 rounded-control text-xs text-primaryBlue underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

export function useSiteNews() {
  return useQuery({ queryKey: ['site-news'], queryFn: getSiteNews }).data?.posts ?? []
}

export function SiteNews({ fresh = false }: { fresh?: boolean } = {}) {
  const now = useNow()
  const headlines = useSiteNews()
  const blog = useQuery({ queryKey: ['blog-posts'], queryFn: getBlog, enabled: !fresh })
  const posts = blog.data?.posts ?? []
  const pane = fresh ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'flex min-h-0 min-w-0 flex-col'
  return (
    <div className={fresh ? 'flex shrink-0 flex-col gap-6 md:flex-row' : 'mt-1 grid shrink-0 grid-cols-2 gap-4 max-md:grid-cols-1'}>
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
          {SLOTS.map((slot) => {
            const item = headlines[slot]
            return (
              <li key={item?.id ?? `slot-${slot}`} className="flex h-6 items-baseline gap-2">
                {item && (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
                    <time dateTime={new Date(item.publishedAt).toISOString()} className="shrink-0 text-xs text-textTertiary">
                      {newsDate(item.publishedAt, now)}
                    </time>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </section>
      {fresh ? (
        <section aria-labelledby="new-title" className={pane}>
          <h2 className="flex items-end">
            <NewPill />
          </h2>
          <NewPosts limit={3} />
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
          {SLOTS.map((slot) => {
            const post = posts[slot]
            return (
              <li key={post?.slug ?? `slot-${slot}`} className="h-[2.375rem]">
                {post && (
                  <ExternalLink href={post.url} className={ROW_LINK}>
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm">{post.title}</span>
                      <time dateTime={post.publishedAt === null ? undefined : new Date(post.publishedAt).toISOString()} className="shrink-0 text-xs text-textTertiary">
                        {newsDate(post.publishedAt, now)}
                      </time>
                    </span>
                    {post.excerpt ? <span className="line-clamp-1 text-xs text-textTertiary">{post.excerpt}</span> : null}
                  </ExternalLink>
                )}
              </li>
            )
          })}
        </ul>
      </section>
      )}
    </div>
  )
}
