import { memo, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { byMonth, newsAgo, newsDay, newsMoment, newsParts } from '@/app/home/news-log'
import { newsPath } from '@/app/home/news-slug'
import { NewsBody } from '@/app/home/news-text'
import type { SiteNewsPost } from '@/contracts/get-site-news'
import { Bone } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export const NEWS_PAGE =
  'grid grid-cols-[minmax(0,760px)_240px] items-start justify-center gap-x-20 pb-2 pt-2 max-xl:gap-x-10 max-lg:grid-cols-[minmax(0,760px)_200px] max-lg:gap-x-6 max-md:block max-md:p-0 max-md:pb-8'
export const LOG =
  'relative min-h-64 before:absolute before:bottom-0 before:left-[calc(6.25rem+3px)] before:top-1.5 before:w-px before:bg-primaryStroke max-md:before:hidden'
const ENTRY =
  'relative grid scroll-mt-8 grid-cols-[7.5rem_minmax(0,1fr)] pb-7 before:absolute before:left-[6.25rem] before:top-2.5 before:size-[9px] before:border max-md:block max-md:border-b max-md:border-primaryStroke max-md:px-4 max-md:pb-4 max-md:pt-3 max-md:last:border-b-0 max-md:before:hidden'
const NODES = {
  plain: 'before:border-secondaryStroke before:bg-background',
  new: 'before:border-primaryBlue before:bg-primaryBlue',
  bad: 'before:border-decrease before:bg-decrease'
}
const GUTTER = 'flex w-[5.75rem] flex-col font-code max-md:w-auto max-md:flex-row'
const DATE = 'whitespace-nowrap text-xs leading-7 text-textSecondary max-md:leading-5'
const AGO =
  "whitespace-nowrap text-[0.6875rem] leading-4 text-textTertiary max-md:flex max-md:text-xs max-md:leading-5 max-md:before:mx-1.5 max-md:before:content-['·']"
const TITLE =
  'block truncate rounded-card text-base font-semibold leading-7 text-textPrimary hover:text-primaryBlueHover focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-primaryBlue max-md:text-[1.0625rem] max-md:leading-[44px]'
export const NOTE = 'text-[0.9375rem] leading-7 text-textSecondary'
export const NOTE_STRONG = 'text-base font-semibold leading-7 text-textPrimary'
export const NEWS_BUTTON = 'h-8 text-[0.8125rem] font-medium max-md:h-11 max-md:px-4 max-md:text-sm'
export const STEP_BUTTON = cn(NEWS_BUTTON, 'border-secondaryStroke bg-transparent text-textSecondary hover:text-textPrimary disabled:opacity-[0.35]')

const PART = cn(
  'gap-0 text-[0.9375rem] leading-6',
  '[&_h2]:text-[0.9375rem] [&_h2]:font-semibold [&_h2]:leading-6 [&_h3]:font-code [&_h3]:text-xs [&_h3]:font-medium [&_h3]:leading-6 [&_h3]:text-textTertiary',
  '[&_ul]:list-none [&_ul]:pl-0 [&_ol]:list-none [&_ol]:pl-0 [&_ol]:[counter-reset:n]',
  '[&_li]:relative [&_li]:pl-6 [&_li]:before:absolute [&_li]:before:left-0 [&_li]:before:font-code [&_li]:before:text-xs [&_li]:before:leading-6 [&_li]:before:text-textTertiary',
  "[&_ul>li]:before:content-['-'] [&_ol>li]:[counter-increment:n] [&_ol>li]:before:content-[counter(n)_'.']",
  '[&_strong]:font-semibold [&_a]:rounded-card hover:[&_a]:text-primaryBlueHover'
)

export const NewsLogBody = memo(function NewsLogBody({ id, body }: { id?: string; body: string }) {
  const parts = useMemo(() => newsParts(body), [body])
  return (
    <div id={id} className="flex flex-col gap-3">
      {parts.map((part, i) => (
        <NewsBody key={i} body={part} className={PART} />
      ))}
    </div>
  )
})

export function NewsAgo({ at, now }: { at: number; now: number }) {
  return (
    <Tooltip content={newsMoment(at)}>
      <time dateTime={new Date(at).toISOString()}>{newsAgo(at, now)}</time>
    </Tooltip>
  )
}

interface NewsEntryProps {
  as?: 'li' | 'div'
  slug?: string
  node?: keyof typeof NODES
  date: ReactNode
  ago?: ReactNode
  children: ReactNode
}

export function NewsEntry({ as: Tag = 'li', slug, node = 'plain', date, ago, children }: NewsEntryProps) {
  return (
    <Tag data-entry={slug} className={cn(ENTRY, NODES[node])}>
      <div data-gutter className={GUTTER}>
        <span className={DATE}>{date}</span>
        {ago && <span className={AGO}>{ago}</span>}
      </div>
      <div className="min-h-[6.25rem] min-w-0 max-md:min-h-[calc(44px+3rem)]">{children}</div>
    </Tag>
  )
}

export function NewsRow({ post, first, now }: { post: SiteNewsPost; first: boolean; now: number }) {
  return (
    <NewsEntry slug={post.id} node={first ? 'new' : 'plain'} date={newsDay(post.publishedAt)} ago={<NewsAgo at={post.publishedAt} now={now} />}>
      <h2>
        <Link to={newsPath(post)} className={TITLE}>
          {post.title}
        </Link>
      </h2>
      <NewsLogBody body={post.body} />
    </NewsEntry>
  )
}

function BoneLine({ box, bone }: { box: string; bone: string }) {
  return (
    <span className={cn('flex items-center', box)}>
      <Bone className={bone} />
    </span>
  )
}

export function NewsBones({ as, title, last, post = false }: { as?: 'li' | 'div'; title: string; last: string; post?: boolean }) {
  return (
    <NewsEntry
      as={as}
      date={<BoneLine box="h-7 max-md:h-5" bone="h-3 w-11" />}
      ago={<BoneLine box="h-4 max-md:h-5" bone="h-2.5 w-16" />}
    >
      <BoneLine box={post ? 'mb-2 h-7 max-md:mb-2.5 max-md:mt-2' : 'h-7 max-md:h-[44px]'} bone={cn(post ? 'h-5' : 'h-3.5', title)} />
      <BoneLine box="h-6" bone="h-3 w-full" />
      <BoneLine box="h-6" bone="h-3 w-[92%] max-md:w-[70%]" />
      <BoneLine box="h-6 max-md:hidden" bone={cn('h-3', last)} />
    </NewsEntry>
  )
}

export function NewsToday({ node, ago, children }: { node?: keyof typeof NODES; ago?: string; children: ReactNode }) {
  return (
    <div className={LOG}>
      <NewsEntry as="div" node={node} date={newsDay(Date.now())} ago={ago}>
        {children}
      </NewsEntry>
    </div>
  )
}

const RAIL =
  'sticky top-[calc(var(--banner-h,0px)+var(--title-row,3rem)+2rem)] flex max-h-[calc(100dvh-var(--banner-h,0px)-var(--title-row,3rem)-3rem)] flex-col overflow-y-auto overflow-x-hidden max-md:hidden'
const RAIL_MONTH = 'mt-2 shrink-0 border-t border-primaryStroke pt-1 font-code text-[0.6875rem] font-medium leading-6 text-textTertiary'
const RAIL_ROW =
  'grid h-8 shrink-0 grid-cols-[3.5rem_minmax(0,1fr)] items-center rounded-card border-l px-2 text-[0.8125rem] hover:bg-backgroundSecondary hover:text-textPrimary focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue'

interface NewsRailProps {
  posts: SiteNewsPost[]
  current: string | undefined
  onPick?: (e: MouseEvent<HTMLAnchorElement>, id: string) => void
}

export function NewsRail({ posts, current, onPick }: NewsRailProps) {
  const rail = useRef<HTMLElement | null>(null)
  const months = useMemo(() => byMonth(posts), [posts])
  useEffect(() => {
    const box = rail.current
    const row = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !row) return
    const view = box.getBoundingClientRect()
    const at = row.getBoundingClientRect()
    if (at.top < view.top) box.scrollTop -= view.top - at.top + at.height
    else if (at.bottom > view.bottom) box.scrollTop += at.bottom - view.bottom + at.height
  }, [current, posts])
  if (posts.length === 0) return null
  return (
    <nav ref={rail} id="news-rail" aria-labelledby="news-rail-title" className={RAIL}>
      <h2 id="news-rail-title" className="shrink-0 font-code text-[0.6875rem] font-medium leading-7 text-textTertiary">
        latest
      </h2>
      {months.map((group) => (
        <div key={group.month} className="contents">
          <h3 className={RAIL_MONTH}>{group.month}</h3>
          {group.posts.map((post) => {
            const on = post.id === current
            return (
              <Link
                key={post.id}
                to={newsPath(post)}
                aria-current={on || undefined}
                onClick={onPick && ((e) => onPick(e, post.id))}
                className={cn(RAIL_ROW, on ? 'border-primaryBlue bg-backgroundSecondary text-textPrimary' : 'border-transparent text-textSecondary')}
              >
                <span className="font-code text-[0.6875rem] text-textTertiary">{newsDay(post.publishedAt)}</span>
                <span className="truncate">{post.title}</span>
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

const entries = () => [...document.querySelectorAll<HTMLElement>('#news-list > [data-entry]')]
const READING_ROOM = 48

export function NewsJumpRail({ posts }: { posts: SiteNewsPost[] }) {
  const [current, setCurrent] = useState(posts[0]?.id)
  const jumped = useRef<string | null>(null)
  useEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      if (jumped.current) return
      const line = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + READING_ROOM
      let at = posts[0]?.id
      for (const entry of entries()) {
        if (entry.getBoundingClientRect().top > line) break
        at = entry.dataset.entry
      }
      setCurrent(at)
    }
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    const byHand = () => {
      jumped.current = null
    }
    read()
    window.addEventListener('scroll', soon, { passive: true })
    window.addEventListener('resize', soon)
    const HAND = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const
    for (const kind of HAND) window.addEventListener(kind, byHand, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', soon)
      window.removeEventListener('resize', soon)
      for (const kind of HAND) window.removeEventListener(kind, byHand)
    }
  }, [posts])
  const pick = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const entry = entries().find((one) => one.dataset.entry === id)
    if (!entry) return
    e.preventDefault()
    jumped.current = id
    setCurrent(id)
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    entry.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }
  return <NewsRail posts={posts} current={current} onPick={pick} />
}
