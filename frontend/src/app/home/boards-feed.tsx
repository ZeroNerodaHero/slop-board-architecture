import { useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { postLead, postPictures } from '@/app/board/lead'
import { LeadThumb } from '@/app/board/lead-thumb'
import { plainSnippet } from '@/app/board/post-format'
import { useEarlyFilters } from '@/app/board/prefs'
import { setFeedHover, useFeedHeld, useFeedPosts } from '@/app/home/feed-hold'
import { allows } from '@/contracts/board-filters'
import { NEWS_KEY, newsCopy } from '@/app/home/last-news'
import { NewsPreviewCard, useNewsPreviewAhead } from '@/app/home/NewsPreviewCard'
import { newsSlot } from '@/app/home/news-slot'
import { newsPath } from '@/app/home/news-slug'
import { NewsWords } from '@/app/home/news-words'
import { getSiteNews, type SiteNewsPost } from '@/contracts/get-site-news'
import type { FeedPost } from '@/contracts/model'
import { loadOptions, comesBack, useFirstLoad } from '@/infra/first-load'
import { useLastCopy } from '@/infra/last-copy'
import { useReducedMotion } from '@/infra/mobile'
import { TAB_LONG } from '@/infra/query-client'
import { olderThan } from '@/infra/tab-return'
import { Button } from '@/shared-components/Button'
import { ClosedText } from '@/shared-components/ClosedText'
import { RowText } from '@/shared-components/RowText'
import { NEW_LINE, OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { ThreadPreviewCard } from '@/shared-components/ThreadPreviewCard'
import { Tooltip } from '@/shared-components/Tooltip'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'
import { HIDE_BARS } from '@/utils/hide-bars'

const ROWS = 8
const PHONE_NEWS_ROWS = 4
const STILL_MS = 120
const SLOTS = Array.from({ length: ROWS }, (_, i) => i)
const TABLE = 'overflow-hidden font-code text-[11.5px] max-md:text-[11px]'
const HEAD = 'grid h-5 items-center border-b border-secondaryStroke text-[10.5px] font-medium tracking-[0.02em] text-textTertiary'
const ROW = 'h-6 shrink-0 odd:bg-backgroundSecondary max-md:h-8'
const NEW_BOX = 'relative h-[13.25rem] scroll-pt-5 overflow-y-auto overflow-x-hidden font-code text-[11.5px] [overflow-anchor:none] max-md:h-[17.25rem] max-md:text-[11px]'
const EMPTY_ROW = 'h-6 shrink-0 odd:bg-backgroundSecondary/45 max-md:h-8'
const ROW_LINK =
  'grid h-full items-center rounded-card outline-none hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'
const CELL = 'truncate px-1.5 max-md:px-[5px]'
const CUT = `${CELL} pointer-events-none`
const TEXT_MOST = 280
const AGE = 'text-right text-textTertiary'
const NEW_COLS = 'grid-cols-[4.5rem_minmax(0,2fr)_minmax(0,3fr)_1.75rem_4.375rem] max-md:grid-cols-[4.25rem_minmax(0,2fr)_minmax(0,3fr)_1.625rem_4.125rem]'
const NEWS_COLS = 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4.375rem] max-md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_4.125rem]'

interface Arrivals {
  key: string
  known: Set<number> | null
  landed: Set<number>
}

export function useArrivals(ids: number[]): Set<number> {
  const key = ids.join(',')
  const [seen, setSeen] = useState<Arrivals>({ key: '', known: null, landed: new Set() })
  if (seen.key !== key) {
    const known = seen.known
    const landed = known ? new Set(ids.filter((id) => !known.has(id))) : new Set<number>()
    setSeen({ key, known: ids.length > 0 ? new Set([...(known ?? []), ...ids]) : null, landed })
  }
  return seen.landed
}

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

function NewRow({ post, eager }: { post: FeedPost; eager: boolean }) {
  const [onAge, setOnAge] = useState(false)
  const quote = quoteOf(post)
  const lead = postLead(post)
  return (
    <ThreadPreviewCard thread={post} no={post.postId} title={post.subject} text={post.text} most={TEXT_MOST} quote={quote} pictures={postPictures(post)} place="beside" off={onAge}>
      <Link to={`/board/${post.board}/${post.slug}#p${post.postId}`} className={cn(ROW_LINK, NEW_COLS)}>
        <span className={cn(CUT, 'font-semibold text-primaryBlue')}>/{post.board}/</span>
        <span className={cn(CUT, post.kind === 'thread' ? 'font-semibold text-textPrimary' : 'text-textTertiary')}>{signPieces(post.subject)}</span>
        <span className={cn(CUT, 'text-textSecondary')}>
          {quote && <span className="text-textTertiary [unicode-bidi:isolate]"><ClosedText text={`> ${quote} `} /></span>}
          <span className={quote ? '[unicode-bidi:isolate]' : undefined}>
            <RowText text={plainSnippet(post.text, 280)} />
          </span>
        </span>
        <span className="flex items-center justify-center">
          {(lead.thumb || lead.video) && (
            <span className="relative h-4 w-[22px] overflow-hidden border border-secondaryStroke bg-background">
              <LeadThumb src={lead.thumb} video={lead.video} side={160} mark={null} eager={eager} home />
            </span>
          )}
        </span>
        <span className={cn(CELL, AGE)}>
          <span onPointerEnter={() => setOnAge(true)} onPointerLeave={() => setOnAge(false)}>
            <Tooltip content={new Date(post.at).toLocaleString()} alone>
              <Ago short at={post.at} />
            </Tooltip>
          </span>
        </span>
      </Link>
    </ThreadPreviewCard>
  )
}

function NewPosts() {
  const { filters, ready } = useEarlyFilters()
  const posts = useFeedPosts()
  const shown = posts.filter((post) => ready && allows(filters, `${post.subject} ${plainSnippet(post.text, 280)} ${quoteOf(post) ?? ''}`))
  const arrived = useArrivals(shown.map((post) => post.postId))
  const still = useReducedMotion()
  const box = useRef<HTMLDivElement>(null)
  const top = useRef<number | undefined>(undefined)
  const settling = useRef<number | undefined>(undefined)
  const first = shown[0]?.postId

  useLayoutEffect(() => {
    const el = box.current
    const added = shown.findIndex((post) => post.postId === top.current)
    if (el && added > 0 && el.scrollTop > 0) el.scrollTop += added * (el.querySelector('li')?.offsetHeight ?? 0)
    top.current = first
  }, [first])

  useEffect(() => () => setFeedHover(false), [])

  const settle = (from: number) => {
    const el = box.current
    const row = el?.querySelector('li')?.getBoundingClientRect().height
    if (!el || !row || el.scrollTop !== from) return
    const top = Math.round(from / row) * row
    if (Math.abs(top - from) >= 1) el.scrollTo({ top, behavior: still ? 'auto' : 'smooth' })
  }

  return (
    <div
      ref={box}
      data-tip-clip=""
      id="home-feed"
      className={cn(NEW_BOX, HIDE_BARS)}
      onScrollEnd={(e) => {
        window.clearTimeout(settling.current)
        settling.current = window.setTimeout(settle, STILL_MS, e.currentTarget.scrollTop)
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
      <div aria-hidden className={cn(HEAD, NEW_COLS, 'sticky top-0 z-10 bg-background')}>
        <span className={CELL}>board</span>
        <span className={CELL}>subject</span>
        <span className={CELL}>text</span>
        <span />
        <span className={cn(CELL, 'text-right')}>age</span>
      </div>
      <ul className="flex flex-col">
        {shown.map((post, at) => (
          <li key={post.postId} className={cn(ROW, arrived.has(post.postId) && 'motion-safe:animate-feed-in')}>
            <NewRow post={post} eager={at < ROWS} />
          </li>
        ))}
        {SLOTS.slice(shown.length).map((slot) => (
          <li key={`slot-${slot}`} aria-hidden className={EMPTY_ROW} />
        ))}
      </ul>
    </div>
  )
}


export function useSiteNews() {
  const query = useQuery({ queryKey: NEWS_KEY, queryFn: () => getSiteNews(loadOptions(NEWS_KEY)), refetchOnWindowFocus: olderThan(60_000), meta: comesBack(), ...TAB_LONG })
  const { failure, retry } = useFirstLoad(NEWS_KEY, query.refetch)
  const failed = !!failure || (query.isError && !query.data)
  return {
    posts: query.data?.posts ?? [],
    loading: query.isPending && !failed,
    failed,
    retrying: query.isFetching && !failure,
    retry: () => void retry()
  }
}

function useHomeNews() {
  const last = useLastCopy(newsCopy)
  const news = useSiteNews()
  return last && (news.loading || news.failed) ? { ...news, posts: last.posts, loading: false, failed: false } : news
}

const PANE = 'flex min-w-0 flex-col justify-between'
const NEWS_LINK =
  'outline-none hover:border-textPrimary focus-visible:border-textPrimary bubble:hover:bg-secondaryStroke bubble:focus-visible:bg-secondaryStroke'

function HeadlineRow({ item }: { item: SiteNewsPost }) {
  const [onAge, setOnAge] = useState(false)
  return (
    <NewsPreviewCard post={item} off={onAge}>
      <Link to={newsPath(item)} className={cn(ROW_LINK, NEWS_COLS)}>
        <span className={cn(CUT, 'font-semibold text-textPrimary')}>{item.title}</span>
        <span className={CUT}>
          <NewsWords body={item.body} />
        </span>
        <span className={cn(CELL, AGE)}>
          <span onPointerEnter={() => setOnAge(true)} onPointerLeave={() => setOnAge(false)}>
            <Tooltip content={new Date(item.publishedAt).toLocaleString()} alone>
              <Ago short at={item.publishedAt} />
            </Tooltip>
          </span>
        </span>
      </Link>
    </NewsPreviewCard>
  )
}

export function SiteNews() {
  const { posts: headlines, loading, failed, retrying, retry } = useHomeNews()
  useNewsPreviewAhead()
  const show = newsSlot({ loading, failed, count: headlines.length })
  return (
    <div className="grid shrink-0 gap-6 md:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
      <section aria-labelledby="new-title" data-title="new posts" className={PANE}>
        <h2 className="flex min-h-9 items-center">
          <NewPill />
        </h2>
        <NewPosts />
      </section>
      <section aria-labelledby="home-news-title" data-title="site news" className={PANE}>
        <h2 className="flex min-h-9 items-center">
          <Link id="home-news-title" to="/news" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-sm', NEWS_LINK)}>
            site news
          </Link>
        </h2>
        <div className={TABLE}>
          <div aria-hidden className={cn(HEAD, NEWS_COLS)}>
            <span className={CELL}>title</span>
            <span className={CELL}>text</span>
            <span className={cn(CELL, 'text-right')}>age</span>
          </div>
          <div className="relative">
            <ul id="home-news" className="flex flex-col">
              {SLOTS.map((slot) => {
                const item = headlines[slot]
                const phone = slot >= PHONE_NEWS_ROWS && 'max-md:hidden'
                if (!item) return <li key={`slot-${slot}`} aria-hidden className={cn(EMPTY_ROW, phone)} />
                return (
                  <li key={item.id} className={cn(ROW, phone)}>
                    <HeadlineRow item={item} />
                  </li>
                )
              })}
            </ul>
            <div role="status" className="pointer-events-none absolute inset-0">
              {show === 'failed' && (
                <div id="home-news-failed" className="absolute inset-0 flex items-center justify-center gap-3 text-center font-sans">
                  <p className="text-sm text-textSecondary">news did not load</p>
                  <Button id="home-news-retry" size="sm" className="pointer-events-auto" disabled={retrying} onClick={retry}>
                    try again
                  </Button>
                </div>
              )}
              {show === 'empty' && (
                <p id="home-news-empty" className="absolute inset-0 flex items-center justify-center text-center font-sans text-sm text-textSecondary">
                  no news yet
                </p>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
