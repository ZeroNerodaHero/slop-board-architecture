import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { postLead } from '@/app/board/lead'
import { LeadThumb } from '@/app/board/lead-thumb'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { setFeedHover, useFeedHeld, useFeedPosts } from '@/app/home/feed-hold'
import { allows } from '@/contracts/board-filters'
import { newsSlot } from '@/app/home/news-slot'
import { newsPath } from '@/app/home/news-slug'
import { NewsLinkMark, NewsPreview } from '@/app/home/news-text'
import { getSiteNews } from '@/contracts/get-site-news'
import type { FeedPost } from '@/contracts/model'
import { Button, buttonClassName } from '@/shared-components/Button'
import { NEW_LINE, OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const NEW_ROWS = 3
const SLOTS = Array.from({ length: NEW_ROWS }, (_, i) => i)
const NEW_ROW = 'h-[4.75rem] shrink-0 border-b border-primaryStroke last:border-b-0'
const ROW_LINK =
  'flex h-full items-center gap-2 overflow-hidden rounded-card px-2 py-2 outline-none hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function NewPill() {
  const paused = useFeedHeld()
  return (
    <span id="new-title" className={cn(SECTION_TITLE, 'bubble:before:hidden text-sm', paused ? 'border-decrease bubble:before:bg-decrease' : NEW_LINE)}>
      <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-control', paused ? 'bg-decrease' : 'bg-increase')} />
      {paused ? 'paused' : 'new posts'}
    </span>
  )
}

function quoteOf(post: FeedPost): string | null {
  const quoted = post.kind === 'reply' ? plainSnippet(post.reply?.text ?? '', 120).replace(/\s+/g, ' ').trim() : ''
  return quoted && quoted !== post.subject.replace(/\s+/g, ' ').trim() ? quoted : null
}

function NewPosts() {
  const posts = useFeedPosts()
  const { filters } = useFilters()
  const shown = posts.filter((post) => allows(filters, `${post.subject} ${plainSnippet(post.text, 280)} ${quoteOf(post) ?? ''}`)).slice(0, NEW_ROWS)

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
          {SLOTS.map((slot) => {
            const post = shown[slot]
            if (!post) return <li key={`slot-${slot}`} aria-hidden className={NEW_ROW} />
            const quote = quoteOf(post)
            const lead = postLead(post)
            return (
              <li key={post.postId} className={NEW_ROW}>
                <Link to={`/board/${post.board}/${post.slug}#p${post.postId}`} className={ROW_LINK}>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2 text-xs">
                      <span className="font-semibold text-primaryBlue">/{post.board}/</span>
                      <span className={cn('min-w-0 flex-1 truncate', post.kind === 'thread' ? 'font-semibold text-textPrimary' : 'text-textTertiary')}>{post.subject}</span>
                      <Tooltip content={new Date(post.at).toLocaleString()}>
                        <Ago at={post.at} className="shrink-0 text-textTertiary" />
                      </Tooltip>
                    </span>
                    {quote && <span className="mt-1 block truncate text-xs text-textTertiary">{quote}</span>}
                    <span className={cn('mt-0.5 text-sm text-textPrimary', quote ? 'line-clamp-1' : 'line-clamp-2')}>{plainSnippet(post.text, 280)}</span>
                  </span>
                  {(lead.thumb || lead.video) && (
                    <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-background">
                      <LeadThumb src={lead.thumb} video={lead.video} side={160} mark="sm" />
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


export function useSiteNews() {
  const query = useQuery({ queryKey: ['site-news'], queryFn: getSiteNews })
  return {
    posts: query.data?.posts ?? [],
    loading: query.isPending && !query.isError,
    failed: query.isError && !query.data,
    retrying: query.isFetching,
    retry: () => void query.refetch()
  }
}

const PANE = 'flex min-w-0 flex-col md:min-h-0 md:flex-1'

export function SiteNews() {
  const { posts: headlines, loading, failed, retrying, retry } = useSiteNews()
  const show = newsSlot({ loading, failed, count: headlines.length })
  return (
    <div className="flex shrink-0 flex-col gap-6 md:flex-row">
      <section aria-labelledby="home-news-title" data-title="site news" className={PANE}>
        <h2 className="flex min-h-9 items-center justify-between gap-2">
          <span id="home-news-title" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-sm')}>
            site news
          </span>
          <Link id="home-news-all" to="/news" className={buttonClassName('secondary', 'shrink-0', 'sm')}>
            all news
          </Link>
        </h2>
        <div className="relative">
          <ul id="home-news" className="flex flex-col">
            {SLOTS.map((slot) => {
              const item = headlines[slot]
              if (!item) return <li key={`slot-${slot}`} aria-hidden className="h-[4.75rem] shrink-0" />
              return (
                <li key={item.id} className={NEW_ROW}>
                  <Link to={newsPath(item)} className={ROW_LINK}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-textPrimary">{item.title}</span>
                        {item.href && <NewsLinkMark href={item.href} />}
                        <Tooltip content={new Date(item.publishedAt).toLocaleString()}>
                          <Ago at={item.publishedAt} className="shrink-0 text-textTertiary" />
                        </Tooltip>
                      </span>
                      <NewsPreview body={item.body} className="mt-0.5 line-clamp-2 text-sm leading-[1.125rem]" />
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
          <div role="status" className="pointer-events-none absolute inset-0">
            {show === 'failed' && (
              <div id="home-news-failed" className="absolute inset-0 flex items-center justify-center gap-3 text-center">
                <p className="text-sm text-textSecondary">news did not load</p>
                <Button id="home-news-retry" size="sm" className="pointer-events-auto" disabled={retrying} onClick={retry}>
                  try again
                </Button>
              </div>
            )}
            {show === 'empty' && (
              <p id="home-news-empty" className="absolute inset-0 flex items-center justify-center text-center text-sm text-textSecondary">
                no news yet
              </p>
            )}
          </div>
        </div>
      </section>
      <section aria-labelledby="new-title" data-title="new posts" className={PANE}>
        <h2 className="flex min-h-9 items-center">
          <NewPill />
        </h2>
        <NewPosts />
      </section>
    </div>
  )
}
