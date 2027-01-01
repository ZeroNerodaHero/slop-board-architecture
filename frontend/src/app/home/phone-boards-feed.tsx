import { RiReplyFill } from '@remixicon/react'
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { postLead } from '@/app/board/lead'
import { LeadThumb } from '@/app/board/lead-thumb'
import { plainSnippet } from '@/app/board/post-format'
import { useEarlyFilters } from '@/app/board/prefs'
import { boardHue } from '@/app/home/board-hue'
import { useArrivals } from '@/app/home/arrivals'
import { FEED_ROW, wholeRows } from '@/app/home/boards-room'
import { useFeedLoad } from '@/app/home/feed-hold'
import { FeedTabRow, useFeedTab } from '@/app/home/feed-tabs'
import { stillPosts } from '@/app/home/feed-still'
import { Gallery } from '@/app/home/gallery'
import { useKeptTop } from '@/app/home/kept-top'
import { allows } from '@/contracts/board-filters'
import type { FeedPost } from '@/contracts/model'
import { Button } from '@/shared-components/Button'
import { signPieces } from '@/shared-components/direction-marks'
import { RowText } from '@/shared-components/RowText'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { HIDE_BARS } from '@/utils/hide-bars'

const ROWS = 6
const AWAY = 1
const ROW =
  'flex h-[50px] items-center gap-[9px] rounded-card border border-transparent bg-[color:var(--board-row)] pl-[6px] pr-[9px] text-textPrimary outline-none hover:border-[color:var(--board-ink)] focus-visible:border-[color:var(--board-ink)] active:border-[color:var(--board-ink)]'
const THUMB = 'relative grid h-[36px] w-[36px] shrink-0 place-items-center overflow-hidden rounded-[calc(var(--r-card)*2/3)]'

const FLOOR = 'pb-[max(10px,env(safe-area-inset-bottom))]'
const STILL = 'touch-pan-x touch-pinch-zoom'
const BOX = cn('min-h-0 flex-1 overflow-x-hidden rounded-t-card', HIDE_BARS)

function FeedShell({ stands, near, children }: { stands: boolean; near: boolean; children: ReactNode }) {
  const { tab } = useFeedTab()
  return (
    <section aria-label="newest" className={cn('relative', stands && 'flex min-h-0 flex-1 flex-col')}>
      <h2 id="home-boards-newest" className={cn('flex h-[44px] items-end pb-0.5 bubble:items-center bubble:pb-0', stands && `shrink-0 ${STILL}`)}>
        <FeedTabRow title="home-boards-new" panel="home-boards-new-panel" />
      </h2>
      {tab === 'media' ? (
        <Gallery place="boards-media" near={near} className={stands ? 'min-h-0 flex-1 overscroll-y-contain' : 'h-[310px]'} under={stands ? FLOOR : undefined} quiet={stands ? STILL : undefined} />
      ) : (
        <div id="home-boards-new-panel" role="tabpanel" aria-labelledby="home-boards-new" className={cn(stands && 'flex min-h-0 flex-1 flex-col')}>
          {children}
        </div>
      )}
    </section>
  )
}

function useWhole(box: RefObject<HTMLElement | null>): number {
  const [whole, setWhole] = useState(ROWS)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setWhole(wholeRows(el.clientHeight, parseFloat(getComputedStyle(el.firstElementChild ?? el).paddingBottom) || 0))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [box])
  return whole
}

function EmptySlots({ from = 0, to }: { from?: number; to: number }) {
  return Array.from({ length: Math.max(0, to - from) }, (_, at) => <li key={`slot-${from + at}`} aria-hidden style={{ height: FEED_ROW }} className="shrink-0 rounded-card border border-primaryStroke" />)
}

function Slots({ stands }: { stands: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const whole = useWhole(box)
  return (
    <div ref={box} className={cn(stands && cn(BOX, STILL, 'overflow-y-hidden'))}>
      <ul className={cn('flex flex-col gap-[2px]', stands && FLOOR)}>
        <EmptySlots to={stands ? whole : ROWS} />
      </ul>
    </div>
  )
}

function bareWords(post: FeedPost): string {
  if (post.images.length) return 'picture'
  if (post.file) return post.file.kind === 'video' ? 'video' : 'file'
  return post.audio ? 'voice message' : `no.${post.postId}`
}

function FeedRow({ post, hue, near, slides = false }: { post: FeedPost; hue: number; near: boolean; slides?: boolean }) {
  const thread = post.kind === 'thread'
  const lead = postLead(post)
  const text = plainSnippet(post.text, 280).replace(/\s+/g, ' ').trim()
  const subject = post.subject.trim()
  return (
    <li className={cn('shrink-0 rounded-card', slides && 'motion-safe:animate-feed-in')}>
      <Link
        to={`/board/${post.board}/${post.slug}#p${post.postId}`}
        data-post={post.postId}
        aria-label={`open /${post.board}/ ${thread ? 'thread' : 'reply'} no.${post.postId}`}
        className={ROW}
        style={boardHue(hue)}
      >
        <span aria-hidden className={cn(THUMB, thread ? 'bg-[color:var(--board-picture)]' : 'bg-[color:var(--board-fill)] text-[color:var(--board-ink)]')}>
          {thread ? near && (lead.thumb || lead.video) && <LeadThumb src={lead.thumb} video={lead.video} side={160} mark={null} home /> : <RiReplyFill size={16} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[13px] leading-[17px]', thread && 'font-semibold')}>
            {thread && subject ? signPieces(subject) : text ? <RowText text={text} /> : bareWords(post)}
          </span>
          <span className="block truncate font-code text-[11px] leading-[15px] text-textSecondary">
            <span className="font-medium text-[color:var(--board-ink)]">/{post.board}/</span> no.{post.postId}
            {!thread && subject && (
              <>
                {' · '}
                <span className="[unicode-bidi:isolate]">{signPieces(subject)}</span>
              </>
            )}
          </span>
        </span>
        <Ago brief at={post.at} className="w-[28px] shrink-0 text-right font-code text-[11px] text-textTertiary" />
      </Link>
    </li>
  )
}

export function FeedBones({ stands, near }: { stands: boolean; near: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const whole = useWhole(box)
  return (
    <FeedShell stands={stands} near={near}>
      <div ref={box} className={cn(stands && cn(BOX, STILL, 'overflow-y-hidden'))}>
        <Skeleton className="flex flex-col gap-[2px]">
          {Array.from({ length: stands ? whole + 2 : ROWS }, (_, at) => (
            <Bone key={at} className="h-[50px] shrink-0 rounded-card" />
          ))}
        </Skeleton>
      </div>
    </FeedShell>
  )
}

export function FeedOutline({ stands, near }: { stands: boolean; near: boolean }) {
  return (
    <FeedShell stands={stands} near={near}>
      <Slots stands={stands} />
    </FeedShell>
  )
}

type ListProps = { posts: readonly FeedPost[]; hues: ReadonlyMap<string, number>; near: boolean }

function useAllowed(posts: readonly FeedPost[]): FeedPost[] {
  const { filters } = useEarlyFilters()
  return posts.filter((post) => allows(filters, `${post.subject} ${plainSnippet(post.text, 280)}`))
}

function FlowList({ posts, hues, near }: ListProps) {
  const shown = useAllowed(posts).slice(0, ROWS)
  return (
    <ul className="flex flex-col gap-[2px]">
      {shown.map((post) => (
        <FeedRow key={post.postId} post={post} hue={hues.get(post.board) ?? 0} near={near} />
      ))}
      <EmptySlots from={shown.length} to={ROWS} />
    </ul>
  )
}

function StandingList({ posts, hues, near, restore }: ListProps & { restore: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [back] = useState(restore)
  const [held, setHeld] = useState<readonly FeedPost[] | null>(null)
  const shown = useAllowed(held ? stillPosts(held, posts) : posts)
  const arrived = useArrivals(shown.map((post) => post.postId))
  const whole = useWhole(box)
  useKeptTop(box, 'boards-new', back)
  return (
    <div
      ref={box}
      id="home-boards-new-list"
      onScroll={(e) => {
        const away = e.currentTarget.scrollTop > AWAY
        if (away !== !!held) setHeld(away ? posts : null)
      }}
      className={cn(BOX, 'overflow-y-auto overscroll-y-contain', shown.length <= whole && STILL)}
    >
      <ul className={cn('flex flex-col gap-[2px]', FLOOR)}>
        {shown.map((post) => (
          <FeedRow key={post.postId} post={post} hue={hues.get(post.board) ?? 0} near={near} slides={arrived.has(post.postId)} />
        ))}
        <EmptySlots from={shown.length} to={whole} />
      </ul>
    </div>
  )
}

export function PhoneFeed({ hues, near, stands, restore }: { hues: ReadonlyMap<string, number>; near: boolean; stands: boolean; restore: boolean }) {
  const { posts, failed, retry } = useFeedLoad()
  const { ready } = useEarlyFilters()
  const { seen } = useFeedTab()
  const lists = stands && !failed && !!posts && ready
  const [past, setPast] = useState({ lists: false, listed: false })
  if (past.lists !== lists) setPast({ lists, listed: past.listed || past.lists })
  if (failed) {
    return (
      <FeedShell stands={stands} near={near}>
        <Slots stands={stands} />
        <div
          id="home-boards-new-failed"
          aria-live="polite"
          className={cn(
            'absolute inset-x-0 top-[44px] flex flex-col items-center justify-center gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary text-sm text-textSecondary',
            stands ? `bottom-[max(10px,env(safe-area-inset-bottom))] ${STILL}` : 'bottom-0'
          )}
        >
          <p>posts did not load</p>
          <Button size="sm" variant="primary" onClick={retry}>
            try again
          </Button>
        </div>
      </FeedShell>
    )
  }
  if (!posts || !ready) return <FeedBones stands={stands} near={near} />
  return (
    <FeedShell stands={stands} near={near}>
      {stands ? <StandingList posts={posts} hues={hues} near={near} restore={restore || past.listed || seen('posts')} /> : <FlowList posts={posts} hues={hues} near={near} />}
    </FeedShell>
  )
}
