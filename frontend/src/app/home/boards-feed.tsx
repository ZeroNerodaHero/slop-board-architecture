import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { useFilters } from '@/app/board/prefs'
import { setFeedHover, useFeedHeld, useFeedPosts } from '@/app/home/feed-hold'
import { allows } from '@/contracts/board-filters'
import { getSiteNews } from '@/contracts/get-site-news'
import type { FeedPost } from '@/contracts/model'
import { NEW_LINE, OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

const NEW_ROWS = 3

function NewPill() {
  const paused = useFeedHeld()
  return (
    <span id="new-title" className={cn(SECTION_TITLE, 'bubble:before:hidden text-sm', paused ? 'border-decrease bubble:before:bg-decrease' : NEW_LINE)}>
      <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-control', paused ? 'bg-decrease' : 'bg-increase')} />
      new posts
    </span>
  )
}

function quoteOf(post: FeedPost): string | null {
  const quoted = post.kind === 'reply' ? post.reply?.text.replace(/\s+/g, ' ').trim() : ''
  return quoted && quoted !== post.subject.replace(/\s+/g, ' ').trim() ? quoted : null
}

function NewPosts() {
  const posts = useFeedPosts()
  const now = useNow()
  const { filters } = useFilters()
  const shown = posts.filter((post) => allows(filters, `${post.subject} ${post.text} ${quoteOf(post) ?? ''}`)).slice(0, NEW_ROWS)

  useEffect(() => () => setFeedHover(false), [])

  return (
    <div className="flex min-h-0 flex-col">
      <div
        id="home-feed"
        className="min-h-0 overflow-y-auto overflow-x-hidden"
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
                      <img src={image.src} alt="" className="h-full w-full object-cover" />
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

const SLOTS = [0, 1, 2]

const MORE =
  'mb-1 ml-auto shrink-0 rounded-control text-xs text-primaryBlue underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

export function useSiteNews() {
  return useQuery({ queryKey: ['site-news'], queryFn: getSiteNews }).data?.posts ?? []
}

const PANE = 'flex min-h-0 min-w-0 flex-1 flex-col'

export function SiteNews() {
  const now = useNow()
  const headlines = useSiteNews()
  return (
    <div className="flex shrink-0 flex-col gap-6 md:flex-row">
      <section aria-labelledby="home-news-title" className={PANE}>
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
                      {ago(new Date(item.publishedAt).toISOString(), now)}
                    </time>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </section>
      <section aria-labelledby="new-title" className={PANE}>
        <h2 className="flex items-end">
          <NewPill />
        </h2>
        <NewPosts />
      </section>
    </div>
  )
}
