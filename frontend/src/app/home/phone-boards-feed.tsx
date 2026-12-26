import { RiReplyFill } from '@remixicon/react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { postLead } from '@/app/board/lead'
import { LeadThumb } from '@/app/board/lead-thumb'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { boardHue } from '@/app/home/board-hue'
import { useFeedLoad } from '@/app/home/feed-hold'
import { allows } from '@/contracts/board-filters'
import type { FeedPost } from '@/contracts/model'
import { Button } from '@/shared-components/Button'
import { signPieces } from '@/shared-components/direction-marks'
import { RowText } from '@/shared-components/RowText'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'

const ROWS = 6
const SLOTS = Array.from({ length: ROWS }, (_, at) => at)
const ROW =
  'flex h-[50px] items-center gap-[9px] rounded-card border border-transparent bg-[color:var(--board-row)] pl-[6px] pr-[9px] text-textPrimary outline-none hover:border-[color:var(--board-ink)] focus-visible:border-[color:var(--board-ink)] active:border-[color:var(--board-ink)]'
const THUMB = 'relative grid h-[36px] w-[36px] shrink-0 place-items-center overflow-hidden rounded-[calc(var(--r-card)*2/3)]'

function FeedShell({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby="home-boards-new" className="relative">
      <h2 id="home-boards-new" className="flex h-[32px] items-center pl-[7px] pt-[10px] font-code text-[10px] font-normal text-textTertiary">
        new
      </h2>
      {children}
    </section>
  )
}

function Rows({ children }: { children: ReactNode }) {
  return <ul className="flex flex-col gap-[2px]">{children}</ul>
}

function EmptySlots({ from = 0 }: { from?: number }) {
  return SLOTS.slice(from).map((slot) => <li key={`slot-${slot}`} aria-hidden className="h-[50px] rounded-card border border-primaryStroke" />)
}

function bareWords(post: FeedPost): string {
  if (post.images.length) return 'picture'
  if (post.file) return post.file.kind === 'video' ? 'video' : 'file'
  return post.audio ? 'voice message' : `no.${post.postId}`
}

function FeedRow({ post, hue, near }: { post: FeedPost; hue: number; near: boolean }) {
  const thread = post.kind === 'thread'
  const lead = postLead(post)
  const text = plainSnippet(post.text, 280).replace(/\s+/g, ' ').trim()
  const subject = post.subject.trim()
  return (
    <li>
      <Link
        to={`/board/${post.board}/${post.slug}#p${post.postId}`}
        data-post={post.postId}
        aria-label={`open /${post.board}/ ${thread ? 'thread' : 'reply'} no.${post.postId}`}
        className={ROW}
        style={boardHue(hue)}
      >
        <span aria-hidden className={cn(THUMB, thread ? 'bg-[color:var(--board-picture)]' : 'bg-[color:var(--board-fill)] text-[color:var(--board-ink)]')}>
          {thread ? near && (lead.thumb || lead.video) && <LeadThumb src={lead.thumb} video={lead.video} side={160} mark={null} /> : <RiReplyFill size={16} />}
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

export function FeedBones() {
  return (
    <FeedShell>
      <Skeleton className="flex flex-col gap-[2px]">
        {SLOTS.map((slot) => (
          <Bone key={slot} className="h-[50px] rounded-card" />
        ))}
      </Skeleton>
    </FeedShell>
  )
}

export function FeedOutline() {
  return (
    <FeedShell>
      <Rows>
        <EmptySlots />
      </Rows>
    </FeedShell>
  )
}

export function PhoneFeed({ hues, near }: { hues: ReadonlyMap<string, number>; near: boolean }) {
  const { posts, failed, retry } = useFeedLoad()
  const { filters, ready } = useFilters()
  if (failed) {
    return (
      <FeedShell>
        <Rows>
          <EmptySlots />
        </Rows>
        <div id="home-boards-new-failed" aria-live="polite" className="absolute inset-x-0 bottom-0 top-[32px] flex flex-col items-center justify-center gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary text-sm text-textSecondary">
          <p>posts did not load</p>
          <Button size="sm" variant="primary" onClick={retry}>
            try again
          </Button>
        </div>
      </FeedShell>
    )
  }
  if (!posts || !ready) return <FeedBones />
  const shown = posts.filter((post) => allows(filters, `${post.subject} ${plainSnippet(post.text, 280)}`)).slice(0, ROWS)
  return (
    <FeedShell>
      <Rows>
        {shown.map((post) => (
          <FeedRow key={post.postId} post={post} hue={hues.get(post.board) ?? 0} near={near} />
        ))}
        <EmptySlots from={shown.length} />
      </Rows>
    </FeedShell>
  )
}
