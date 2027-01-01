import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'

import { byMonth, newsAgo, newsDay, newsMoment } from '@/app/home/news-log'
import { NewsPictures } from '@/app/home/news-pictures'
import { newsPath } from '@/app/home/news-slug'
import { NewsBody } from '@/app/home/news-text'
import type { SiteNewsPost, SiteNewsTitle } from '@/contracts/get-site-news'
import { Button } from '@/shared-components/Button'
import { Bone } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export const LOG =
  'relative min-h-64 before:absolute before:bottom-0 before:left-[calc(5.375rem+4px)] before:top-1.5 before:w-px before:bg-primaryStroke max-md:before:hidden'
const ENTRY =
  'relative grid scroll-mt-5 max-md:scroll-mt-0 grid-cols-[6.5rem_minmax(0,1fr)] pb-7 before:absolute before:left-[5.375rem] before:top-2.5 before:size-[9px] before:border max-md:block max-md:border-b max-md:border-primaryStroke max-md:px-4 max-md:pb-4 max-md:pt-3 max-md:last:border-b-0 max-md:before:hidden'
const NODES = {
  plain: 'before:border-secondaryStroke before:bg-backgroundSecondary',
  new: 'before:border-primaryBlue before:bg-primaryBlue',
  bad: 'before:border-decrease before:bg-decrease'
}
const GUTTER = 'flex w-[5.125rem] flex-col font-code max-md:w-auto max-md:flex-row'
const DATE = 'whitespace-nowrap text-xs leading-7 text-textSecondary max-md:leading-5'
const AGO =
  "whitespace-nowrap text-[0.6875rem] leading-4 text-textTertiary max-md:flex max-md:text-xs max-md:leading-5 max-md:before:mx-1.5 max-md:before:content-['·']"
const TITLE =
  'block truncate rounded-card text-base font-semibold leading-7 text-textPrimary hover:text-primaryBlueHover focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-primaryBlue max-md:text-[1.0625rem] max-md:leading-[44px]'
export const NOTE = 'text-[0.9375rem] leading-7 text-textSecondary'
export const NOTE_STRONG = 'text-base font-semibold leading-7 text-textPrimary'
export const NEWS_BUTTON = 'h-8 text-[0.8125rem] font-medium max-md:h-11 max-md:px-4 max-md:text-sm'

export function NewsAgo({ at, now }: { at: number; now: number }) {
  return (
    <Tooltip content={newsMoment(at)}>
      <time dateTime={new Date(at).toISOString()}>{newsAgo(at, now)}</time>
    </Tooltip>
  )
}

interface NewsEntryProps {
  id?: string
  as?: 'li' | 'div'
  slug?: string
  node?: keyof typeof NODES
  date: ReactNode
  ago?: ReactNode
  children: ReactNode
}

export function NewsEntry({ as: Tag = 'li', id, slug, node = 'plain', date, ago, children }: NewsEntryProps) {
  return (
    <Tag id={id} data-entry={slug} className={cn(ENTRY, NODES[node])}>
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
      <NewsBody body={post.body} />
      {!!post.images?.length && <NewsPictures pictures={post.images} className={post.body.trim() ? 'mt-3' : 'mt-1'} />}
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

export function NewsBones({ title, last }: { title: string; last: string }) {
  return (
    <NewsEntry
      date={<BoneLine box="h-7 max-md:h-5" bone="h-3 w-11" />}
      ago={<BoneLine box="h-4 max-md:h-5" bone="h-2.5 w-16" />}
    >
      <BoneLine box="h-7 max-md:h-[44px]" bone={cn('h-3.5', title)} />
      <BoneLine box="h-6" bone="h-3 w-full" />
      <BoneLine box="h-6" bone="h-3 w-[92%] max-md:w-[70%]" />
      <BoneLine box="h-6 max-md:hidden" bone={cn('h-3', last)} />
    </NewsEntry>
  )
}

export function NewsMissed({ missed, onRetry }: { missed: boolean; onRetry: () => void }) {
  return (
    <NewsEntry id="news-more" node={missed ? 'bad' : 'plain'} date={<BoneLine box={cn('h-7 max-md:h-5', missed && 'invisible')} bone="h-3 w-11" />}>
      <div role="status" className="relative">
        <div className={cn(missed && 'invisible')}>
          <BoneLine box="h-7 max-md:h-[44px]" bone="h-3.5 w-[46%]" />
          <BoneLine box="h-6" bone="h-3 w-full" />
          <BoneLine box="h-6" bone="h-3 w-[92%] max-md:w-[70%]" />
        </div>
        {missed && (
          <div className="absolute inset-x-0 top-0">
            <p className={NOTE_STRONG}>news did not load</p>
            <Button id="news-more-retry" size="sm" className={`mt-2 ${NEWS_BUTTON}`} onClick={onRetry}>
              try again
            </Button>
          </div>
        )}
      </div>
    </NewsEntry>
  )
}

export function NewsToday({ now, node, ago, children }: { now: number; node?: keyof typeof NODES; ago?: string; children: ReactNode }) {
  return (
    <div className={LOG}>
      <NewsEntry as="div" node={node} date={newsDay(now)} ago={ago}>
        {children}
      </NewsEntry>
    </div>
  )
}

const RAIL =
  'relative flex min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain border-r border-primaryStroke bg-background px-2 pb-3 pt-2 max-md:hidden'
const RAIL_MONTH = 'mt-2 shrink-0 border-t border-primaryStroke px-1.5 pt-1 font-code text-[0.6875rem] font-medium leading-6 text-textTertiary'
const RAIL_ROW =
  'grid min-h-8 shrink-0 grid-cols-[2.875rem_minmax(0,1fr)] items-baseline rounded-card border-l px-1.5 py-1.5 text-[0.8125rem] leading-5 hover:bg-backgroundSecondary hover:text-textPrimary focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue'

export function NewsJumpRail({ posts, current }: { posts: SiteNewsTitle[]; current: string | undefined }) {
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
  return (
    <nav ref={rail} id="news-rail" aria-labelledby="news-rail-title" className={RAIL}>
      <h2 id="news-rail-title" className="shrink-0 px-1.5 font-code text-[0.6875rem] font-medium leading-7 text-textTertiary">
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
                className={cn(RAIL_ROW, on ? 'border-primaryBlue bg-backgroundSecondary text-textPrimary' : 'border-transparent text-textSecondary')}
              >
                <span className="font-code text-[0.6875rem] text-textTertiary">{newsDay(post.publishedAt)}</span>
                <span className="line-clamp-2 break-words">{post.title}</span>
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
