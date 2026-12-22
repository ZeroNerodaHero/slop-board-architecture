import { RiFireFill } from '@remixicon/react'
import { type CSSProperties, memo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { greenLine } from '@/app/board/catalog'
import { Ago, useNow } from '@/app/board/clock'
import { useBoards } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import { LeadThumb } from '@/app/board/lead-thumb'
import type { BulletinItem } from '@/app/home/bulletin-service'
import { useBulletinSource } from '@/app/home/bulletin-window'
import { editionDay, FRONT_STORIES, frontPage, smallStories, type StoryPlace } from '@/app/home/front-page'
import { Button } from '@/shared-components/Button'
import { GeneratedAvatar } from '@/shared-components/GeneratedAvatar'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { compactCount } from '@/utils/count'

const MONO = 'font-code text-[10.5px] leading-[14px]'
const STORY = 'flex h-full min-w-0 rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'
const SPAN: Record<StoryPlace, string> = {
  lead: 'col-span-6 bg-background',
  half: 'col-span-3 bg-background',
  ad: 'col-span-2 border-t-[3px] bg-backgroundSecondary',
  'wide-ad': 'col-span-3 border-t-[3px] bg-backgroundSecondary',
  classified: 'col-span-6 bg-backgroundSecondary'
}

export const LEDGER = 'mt-3 flex min-h-[34px] flex-wrap items-center justify-between gap-x-2 border-y border-primaryStroke font-code text-[10.5px] text-textTertiary'

export function Sum({ value, word }: { value: number | undefined; word: string }) {
  return (
    <span>
      <b className="font-semibold text-textPrimary">{value === undefined ? '\u2007' : compactCount(value)}</b> {word}
    </span>
  )
}

function wordsOf(item: BulletinItem): { head: string; lines: string[] } {
  const lines = item.lines.filter(Boolean)
  if (item.subject) return { head: item.subject, lines }
  return { head: lines[0] ?? `no.${item.opNum}`, lines: lines.slice(1) }
}

function Kick({ item, hot = false }: { item: BulletinItem; hot?: boolean }) {
  return (
    <span className={cn('flex min-w-0 shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap', MONO)}>
      <span className="shrink-0 font-semibold" style={{ color: item.color }}>
        /{item.board}/
      </span>
      <span className="truncate text-textTertiary">no.{item.opNum}</span>
      {hot && (
        <span className="ml-auto inline-flex shrink-0 items-center gap-[3px] text-caution">
          <RiFireFill aria-hidden size={10} />
          hottest
        </span>
      )}
    </span>
  )
}

function Picture({ item, className, eager = false, small = false }: { item: BulletinItem; className: string; eager?: boolean; small?: boolean }) {
  if (!item.image && !item.video) return null
  return (
    <span className={cn('relative block shrink-0 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary', className)}>
      <LeadThumb src={item.image} video={item.video} eager={eager} mark={small ? 'sm' : 'md'} />
    </span>
  )
}

function Text({ lines, className }: { lines: string[]; className: string }) {
  if (lines.length === 0) return null
  return (
    <span className={cn('overflow-hidden text-textSecondary [overflow-wrap:anywhere]', className)}>
      {lines.map((line, i) => (
        <span key={i} className={cn(greenLine(line) && 'block text-increase')}>
          {line}{' '}
        </span>
      ))}
    </span>
  )
}

function Writer({ item, named }: { item: BulletinItem; named: boolean }) {
  return (
    <>
      {!item.by && <GeneratedAvatar name={`no.${item.opNum}`} className="h-[18px] w-[18px] border-0" />}
      {named && (
        <span className="truncate">
          {item.by ?? 'anon'} · <Ago short at={item.at} />
        </span>
      )}
    </>
  )
}

function Foot({ item, place }: { item: BulletinItem; place: StoryPlace }) {
  const lead = place === 'lead'
  return (
    <span className={cn('mt-auto flex min-h-[18px] min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap text-textTertiary', MONO)}>
      <Writer item={item} named={place === 'lead' || place === 'half'} />
      <span className="ml-auto shrink-0 text-textSecondary">
        <b className="font-semibold text-textPrimary">{compactCount(item.replies)}</b> {lead ? (item.replies === 1 ? 'reply' : 'replies') : 're'}
        {lead && ` · ${compactCount(item.views)} views`}
      </span>
    </span>
  )
}

const HEAD = 'line-clamp-3 font-bold tracking-[-0.02em] text-textPrimary [overflow-wrap:anywhere]'

function body(item: BulletinItem, place: StoryPlace): ReactNode {
  const { head, lines } = wordsOf(item)
  if (place === 'lead') {
    return (
      <>
        <Kick item={item} hot />
        <Picture item={item} eager className="h-[156px] w-full" />
        <span className={cn(HEAD, 'text-[28px] leading-[1.1] tracking-[-0.035em]')}>{head}</span>
        <Text lines={lines} className="block h-[60px] columns-2 gap-3.5 text-sm leading-5 [column-rule:1px_solid_rgb(var(--primary-stroke))]" />
        <Foot item={item} place={place} />
      </>
    )
  }
  if (place === 'half') {
    return (
      <>
        <Kick item={item} />
        <Picture item={item} eager className="h-[86px] w-full" />
        <span className={cn(HEAD, 'text-[17px] leading-[1.15]')}>{head}</span>
        <Text lines={lines} className="line-clamp-5 text-[13px] leading-[1.42]" />
        <Foot item={item} place={place} />
      </>
    )
  }
  if (place === 'classified') {
    return (
      <>
        {item.image || item.video ? (
          <Picture item={item} small className="h-11 w-16" />
        ) : (
          <span className="flex h-11 w-16 shrink-0 items-center justify-center overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary">
            <GeneratedAvatar name={`no.${item.opNum}`} className="h-full w-auto rounded-none border-0" />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <Kick item={item} />
          <span className="truncate text-sm font-semibold leading-tight text-textPrimary">{head}</span>
        </span>
        <span className={cn('shrink-0 whitespace-nowrap text-textSecondary', MONO)}>
          <b className="font-semibold text-textPrimary">{compactCount(item.replies)}</b> re
        </span>
      </>
    )
  }
  return (
    <>
      <Picture item={item} small className="h-[52px] w-full rounded-none border-0 border-b border-primaryStroke" />
      <span className="flex min-h-0 flex-1 flex-col gap-[5px] px-2 pb-2 pt-[7px]">
        <Kick item={item} />
        <span className={cn(HEAD, 'text-[13px] font-semibold leading-tight tracking-[-0.005em]')}>{head}</span>
        <Foot item={item} place={place} />
      </span>
    </>
  )
}

const INNER: Record<StoryPlace, string> = {
  lead: 'flex-col gap-[7px] pb-3 pt-2.5',
  half: 'flex-col gap-1.5 px-2 pb-[9px] pt-2.5',
  ad: 'flex-col',
  'wide-ad': 'flex-col',
  classified: 'items-center gap-2.5 p-2'
}

const Story = memo(function Story({ item, place }: { item: BulletinItem; place: StoryPlace }) {
  const tint: CSSProperties | undefined = place === 'ad' || place === 'wide-ad' ? { borderTopColor: item.color } : undefined
  return (
    <li className={cn('min-w-0', SPAN[place])} style={tint}>
      <Link to={`/board/${item.board}/${item.slug}`} aria-label={`open thread: ${wordsOf(item).head}`} data-story={place} className={cn(STORY, INNER[place])}>
        {body(item, place)}
      </Link>
    </li>
  )
})

function FrontBones() {
  return (
    <Skeleton id="bulletin-loading" className="flex flex-col gap-2 pt-2.5">
      <Bone className="h-3.5 w-28" />
      <Bone className="h-[156px] w-full rounded-card" />
      <Bone className="h-8 w-4/5" />
      <Bone className="h-[60px] w-full" />
      <Bone className="h-[18px] w-full" />
      <div className="grid grid-cols-2 gap-2">
        <Bone className="h-[186px] rounded-card" />
        <Bone className="h-[186px] rounded-card" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Bone className="h-36 rounded-card" />
        <Bone className="h-36 rounded-card" />
        <Bone className="h-36 rounded-card" />
      </div>
    </Skeleton>
  )
}

export function PhoneBulletin() {
  const { pool, held, show, failure, retry } = useBulletinSource()
  const data = useBoards().data
  const now = useNow(60_000)
  const fresh = new Map(pool.map((item) => [item.id, item]))
  const stories = (held ?? []).slice(0, FRONT_STORIES).map((item) => fresh.get(item.id) ?? item)
  const places = frontPage(stories.length)
  const more = smallStories(stories.length)
  const words = failure && show === 'tiles' ? failureOf(failure) : null
  return (
    <>
      <div className="flex h-10 items-center justify-between gap-2 whitespace-nowrap border-b-[3px] border-double border-secondaryStroke">
        <h2 className="text-[15px] font-bold italic tracking-[-0.01em] text-textPrimary">the bulletin</h2>
        <span className="font-code text-[10px] text-textTertiary">{editionDay(new Date(now))} · hot by replies</span>
      </div>
      {show === 'outline' && <FrontBones />}
      {(show === 'failed' || show === 'empty') && (
        <div id={`bulletin-box-${show}`} aria-live="polite" className="flex h-72 flex-col items-center justify-center gap-3 text-center">
          <p className="text-textSecondary">{show === 'failed' ? 'boards did not load' : 'no threads yet'}</p>
          {show === 'failed' && (
            <Button id="bulletin-retry" size="sm" onClick={retry}>
              try again
            </Button>
          )}
        </div>
      )}
      {show === 'tiles' && (
        <>
          <ul id="front-page" aria-label="hot threads" className="grid grid-cols-6 gap-px border-b border-primaryStroke bg-primaryStroke">
            {stories.slice(0, stories.length - more).map((item, at) => (
              <Story key={item.id} item={item} place={places[at] ?? 'classified'} />
            ))}
            {more > 0 && (
              <li
                aria-hidden
                className="col-span-6 flex h-[34px] items-center gap-2 bg-background font-code text-[10px] tracking-[0.08em] text-textTertiary before:h-px before:flex-1 before:bg-secondaryStroke before:content-[''] after:h-px after:flex-1 after:bg-secondaryStroke after:content-['']"
              >
                classifieds · {more} more
              </li>
            )}
            {stories.slice(stories.length - more).map((item, at) => (
              <Story key={item.id} item={item} place={places[stories.length - more + at] ?? 'classified'} />
            ))}
          </ul>
          <div id="home-stats" className={LEDGER}>
            <Sum value={data?.totals.posts} word="posts" />
            <Sum value={data?.totals.threads} word="threads" />
            <Sum value={data?.totals.images} word="images" />
            <Sum value={data?.boards.length} word="boards" />
          </div>
          <p className="flex h-11 items-center justify-center font-code text-[11px] text-textTertiary">end of today&apos;s edition · swipe for boards</p>
        </>
      )}
      {words && <BoardError id="bulletin-failed" words={words} onClose={retry} retry />}
    </>
  )
}
