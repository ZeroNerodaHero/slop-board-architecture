import { type CSSProperties, memo, type ReactNode, useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

import { greenLine } from '@/app/board/catalog'
import { Ago, useAgoBrief } from '@/app/board/clock'
import { BoardError, failureOf } from '@/app/board/failure'
import { LeadThumb } from '@/app/board/lead-thumb'
import type { BulletinItem } from '@/app/home/bulletin-service'
import { useBulletinSource } from '@/app/home/bulletin-window'
import { FRONT_STORIES, frontPage, smallStories, type StoryPlace } from '@/app/home/front-page'
import { useBox } from '@/infra/small-copy'
import { Button } from '@/shared-components/Button'
import { markedPieces, signPieces, useSigns } from '@/shared-components/direction-marks'
import { GeneratedAvatar } from '@/shared-components/GeneratedAvatar'
import { RowText } from '@/shared-components/RowText'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'

const MONO = 'font-code text-[10.5px] leading-[14px]'
const FITS = 'flex h-3.5 min-w-0 flex-wrap overflow-hidden'
const STORY = 'flex h-full min-w-0 rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'
const SPAN: Record<StoryPlace, string> = {
  lead: 'col-span-6 bg-background',
  half: 'col-span-3 bg-background',
  ad: 'col-span-2 border-t-[3px] bg-backgroundSecondary',
  'wide-ad': 'col-span-3 border-t-[3px] bg-backgroundSecondary',
  classified: 'col-span-6 bg-backgroundSecondary'
}

function wordsOf(item: BulletinItem): { head: string; lines: string[] } {
  const lines = item.lines.filter(Boolean)
  if (item.subject) return { head: item.subject, lines }
  return { head: lines[0] ?? `no.${item.opNum}`, lines: lines.slice(1) }
}

function Kick({ item, place }: { item: BulletinItem; place: StoryPlace }) {
  const narrow = place === 'ad'
  return (
    <span data-kick className={cn('flex h-3.5 min-w-0 shrink-0 gap-1 whitespace-nowrap text-textTertiary', MONO, narrow && '[text-rendering:geometricPrecision]')}>
      <span className={FITS}>
        <span className="max-w-full truncate font-semibold" style={{ color: item.color }}>
          /{item.board}/
        </span>
        {narrow && <span className="w-1 max-w-1 grow basis-[1.8px]" />}
        <span className={cn('shrink-0', !narrow && 'ml-1')}>no.{item.opNum}</span>
      </span>
      <span className={cn(FITS, "-ml-1 flex-1 justify-end before:h-3.5 before:w-0 before:content-['']")}>
        {!item.by && <GeneratedAvatar name={`no.${item.opNum}`} className="ml-1 h-3.5 w-3.5 border-0" />}
        <span className="ml-1 flex min-w-0 max-w-max grow basis-[calc(6ch+4px)] justify-end gap-1">
          <span className="max-w-[calc(round(down,100%_-_1ch_-_3.9px,1ch)_+_0.3px)] truncate">{item.by ?? 'anon'}</span>
          <span className="shrink-0">·</span>
        </span>
      </span>
      <Ago brief at={item.at} className="shrink-0" />
    </span>
  )
}

function Picture({ item, className, eager = false, small = false }: { item: BulletinItem; className: string; eager?: boolean; small?: boolean }) {
  const frame = useRef<HTMLSpanElement>(null)
  const box = useBox(frame)
  if (!item.image && !item.video) return null
  return (
    <span ref={frame} className={cn('relative block shrink-0 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary', className)}>
      <LeadThumb src={item.image} box={box} hint={item.aspect} video={item.video} eager={eager} home mark={small ? 'sm' : 'md'} />
    </span>
  )
}

function Text({ lines, breaks, said, className }: { lines: string[]; breaks?: string; said: string; className: string }) {
  const signs = useSigns(said)
  if (lines.length === 0) return null
  return (
    <span className={cn('overflow-hidden text-textSecondary [overflow-wrap:anywhere]', className, breaks)}>
      {lines.map((line, i) => (
        <span key={i} className={cn(greenLine(line) && 'block text-increase')}>
          {markedPieces(line, signs)}{' '}
        </span>
      ))}
    </span>
  )
}

const HEAD = 'line-clamp-3 font-bold tracking-[-0.02em] text-textPrimary [overflow-wrap:anywhere]'

function body(item: BulletinItem, place: StoryPlace): ReactNode {
  const { head, lines } = wordsOf(item)
  const headBreaks = item.subject ? undefined : item.breaks
  if (place === 'lead') {
    return (
      <>
        <Kick item={item} place={place} />
        <Picture item={item} eager className="h-[156px] w-full" />
        <span className={cn(HEAD, 'text-[28px] leading-[1.1] tracking-[-0.035em]', headBreaks)}>{signPieces(head)}</span>
        <Text lines={lines} breaks={item.breaks} said={item.said} className="block h-[60px] columns-2 gap-3.5 text-sm leading-5 [column-rule:1px_solid_rgb(var(--primary-stroke))]" />
      </>
    )
  }
  if (place === 'half') {
    return (
      <>
        <Kick item={item} place={place} />
        <Picture item={item} eager className="h-[86px] w-full" />
        <span className={cn(HEAD, 'text-[17px] leading-[1.15]', headBreaks)}>{signPieces(head)}</span>
        <Text lines={lines} breaks={item.breaks} said={item.said} className="line-clamp-5 text-[13px] leading-[1.42]" />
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
          <Kick item={item} place={place} />
          <span className={cn('truncate text-sm font-semibold leading-tight text-textPrimary', headBreaks)}>
            <RowText text={head} />
          </span>
        </span>
      </>
    )
  }
  return (
    <>
      <Picture item={item} small className="h-[78px] w-full rounded-none border-0 border-b border-primaryStroke" />
      <span className="flex min-h-0 flex-1 flex-col gap-[5px] px-2 pb-2 pt-[7px]">
        <Kick item={item} place={place} />
        <span className={cn(HEAD, 'text-[13px] font-semibold leading-tight tracking-[-0.005em]', headBreaks)}>{signPieces(head)}</span>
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
  const age = useAgoBrief(item.at)
  const tint: CSSProperties | undefined = place === 'ad' || place === 'wide-ad' ? { borderTopColor: item.color } : undefined
  return (
    <li className={cn('min-w-0', SPAN[place])} style={tint}>
      <Link to={`/board/${item.board}/${item.slug}`} aria-label={`open thread: ${wordsOf(item).head}, ${item.by ?? 'anon'}, ${age}`} data-story={place} className={cn(STORY, INNER[place])}>
        {body(item, place)}
      </Link>
    </li>
  )
})

function KickBones() {
  return (
    <span className="flex shrink-0 justify-between">
      <Bone className="h-3.5 w-1/2" />
      <Bone className="h-3.5 w-1/4" />
    </span>
  )
}

function FrontBones() {
  return (
    <Skeleton id="bulletin-loading" className="flex flex-col gap-px">
      <div className={cn('flex', INNER.lead)}>
        <KickBones />
        <Bone className="h-[156px] rounded-card" />
        <Bone className="h-[31px] w-4/5" />
        <Bone className="h-[60px]" />
      </div>
      <div className="grid grid-cols-2 gap-px">
        {[0, 1].map((at) => (
          <div key={at} className={cn('flex', INNER.half)}>
            <KickBones />
            <Bone className="h-[86px] rounded-card" />
            <Bone className="h-[39px]" />
            <Bone className="h-[92px]" />
          </div>
        ))}
      </div>
      <div className="flex h-[34px] flex-col justify-center">
        <Bone className="h-px" />
      </div>
      <div className="grid grid-cols-3 gap-px">
        {[0, 1, 2].map((at) => (
          <div key={at} className="flex flex-col pt-[3px]">
            <Bone className="h-[78px] rounded-none" />
            <div className="flex flex-col gap-[5px] px-2 pb-2 pt-[7px]">
              <KickBones />
              <Bone className="h-[33px]" />
            </div>
          </div>
        ))}
      </div>
    </Skeleton>
  )
}

export function PhoneBulletin() {
  const { pool, held, show, failure, retry, settle } = useBulletinSource()
  useLayoutEffect(() => {
    if (!held?.length) return
    settle(held.slice(0, FRONT_STORIES).map((item) => item.id), held.length < FRONT_STORIES, FRONT_STORIES)
  }, [held, settle])
  const fresh = new Map(pool.map((item) => [item.id, item]))
  const stories = (held ?? []).slice(0, FRONT_STORIES).map((item) => fresh.get(item.id) ?? item)
  const places = frontPage(stories.length)
  const more = smallStories(stories.length)
  const words = failure && show === 'tiles' ? failureOf(failure) : null
  return (
    <>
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
      )}
      {words && <BoardError id="bulletin-failed" words={words} onClose={retry} retry />}
    </>
  )
}
