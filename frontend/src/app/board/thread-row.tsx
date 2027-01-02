import { RiArrowRightLine, RiChat3Line, RiImageLine, RiLockLine, RiPushpinLine } from '@remixicon/react'
import { Fragment, memo, useMemo } from 'react'
import { Link } from 'react-router-dom'

import { type DrawnCard, drawnLine } from '@/app/board/board-search'
import { LastPost } from '@/app/board/clock'
import { LeadThumb, RowThumb } from '@/app/board/lead-thumb'
import { lineClass, parsePost, renderInline } from '@/app/board/post-format'
import { LIST_FOOT, LIST_LAST, LIST_LEAD, LIST_REPLY, LIST_ROW, LIST_TEXT, LIST_THUMB } from '@/app/board/shapes'
import { FoundText } from '@/app/search/Marked'
import type { LastReply, ThreadCard } from '@/contracts/model'
import { uncover, useCovered } from '@/infra/covered-pictures'
import { markedPieces, signPieces } from '@/shared-components/direction-marks'
import { previewBound } from '@/shared-components/text-bound'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { counted } from '@/utils/count'

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const META = 'text-xs text-textTertiary max-md:hidden'
const THUMB =
  'relative flex shrink-0 items-center justify-center overflow-hidden rounded-card border border-primaryStroke bg-background outline-none hover:border-secondaryStroke focus-visible:border-primaryBlue'

function two(n: number): string {
  return String(n).padStart(2, '0')
}

function timeOf(d: Date): string {
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

function longStamp(at: number): string {
  const d = new Date(at)
  return `${two(d.getMonth() + 1)}/${two(d.getDate())}/${two(d.getFullYear() % 100)}(${DAYS[d.getDay()]})${timeOf(d)}`
}

function replyStamp(at: number, opAt: number): string {
  return new Date(at).toDateString() === new Date(opAt).toDateString() ? timeOf(new Date(at)) : longStamp(at)
}

function Words({ text, words = '', className }: { text: string; words?: string; className: string }) {
  const bound = useMemo(() => previewBound(text), [text])
  const lines = useMemo(() => parsePost(bound.text, location.origin).flat(), [bound])
  const draw = words ? (part: string, key: string) => <FoundText key={key} text={part} signs={bound.signs} words={words} anywhere /> : undefined
  const link = (_href: string, label: string, key: string) => (
    <span key={key} className="text-primaryBlue underline underline-offset-2">
      {draw ? draw(label, key) : markedPieces(label, bound.signs)}
    </span>
  )
  const quote = (id: number, key: string) => (
    <span key={key} className="text-primaryBlue">
      {`>>${id}`}
    </span>
  )
  return (
    <span className={cn('block whitespace-pre-wrap [overflow-wrap:anywhere]', className, bound.className)}>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && '\n'}
          <span className={lineClass(line)}>{renderInline(line.parts, { link, quote, draw, signs: bound.signs })}</span>
        </Fragment>
      ))}
    </span>
  )
}

function Name({ name }: { name: string | null | undefined }) {
  return (
    <span className="inline-flex min-w-0 items-baseline gap-[3px] font-semibold text-increase [overflow-wrap:anywhere]">
      {name ?? 'anonymous'}
      {name && (
        <Tooltip content="has an account">
          <span role="img" aria-label="has an account" className="relative text-[11px] font-normal text-textTertiary">
            ✓
          </span>
        </Tooltip>
      )}
    </span>
  )
}

function No({ n }: { n: number }) {
  return (
    <span className="whitespace-nowrap text-xs text-textTertiary max-md:text-[11px]">
      no.<b className="font-medium text-textSecondary">{n}</b>
    </span>
  )
}

const Thumb = memo(function Thumb({ src, video = false, size, onOpen }: { src: string | null; video?: boolean; size: string; onOpen: (src: string) => void }) {
  const { cover } = useCovered(src)
  if (video)
    return (
      <span aria-hidden className={cn(THUMB, size, 'pointer-events-none')}>
        <LeadThumb src={src} video side={160} mark="sm" />
      </span>
    )
  if (!src)
    return (
      <span aria-hidden className={cn(THUMB, size, 'text-textTertiary hover:border-primaryStroke')}>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" className="h-[22px] w-[22px]">
          <rect x="2.5" y="3" width="11" height="10" />
          <path d="M3 13L13 3" />
        </svg>
      </span>
    )
  return (
    <button type="button" aria-label={cover === null ? 'open picture' : 'show nsfw picture'} className={cn(THUMB, size, cover === null ? 'cursor-zoom-in' : 'cursor-pointer')} onClick={() => (cover === null ? onOpen(src) : uncover(src))}>
      <RowThumb src={src} />
    </button>
  )
})

function Reply({ reply, opAt, onOpen }: { reply: LastReply; opAt: number; onOpen: (src: string) => void }) {
  return (
    <div className={LIST_REPLY}>
      {(reply.thumb || reply.video) && <Thumb src={reply.thumb} video={reply.video} size="mt-0.5 h-10 w-10" onOpen={onOpen} />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-xs leading-4 max-md:gap-x-1.5">
          <Name name={reply.name} />
          <time dateTime={new Date(reply.at).toISOString()} className={cn(META, 'text-[11px]')}>
            {replyStamp(reply.at, opAt)}
          </time>
          <No n={reply.no} />
        </div>
        {reply.text && <Words text={reply.text} className="mt-px line-clamp-2 text-xs leading-[17px] text-textSecondary" />}
      </div>
    </div>
  )
}

const Foot = memo(function Foot({ card }: { card: ThreadCard }) {
  return (
    <div className={cn(LIST_FOOT, 'text-xs tabular-nums text-textTertiary')}>
      <span role="img" aria-label={counted(card.replies, 'reply', 'replies')} className="inline-flex shrink-0 items-center gap-1">
        <RiChat3Line aria-hidden size={12} />
        r: {card.replies}
      </span>
      <span role="img" aria-label={counted(card.images, 'image', 'images')} className="inline-flex shrink-0 items-center gap-1">
        <RiImageLine aria-hidden size={12} />
        i: {card.images}
      </span>
      <Link to={`/board/${card.board}/${card.slug}`} preventScrollReset tabIndex={-1} className="relative ml-auto min-w-0">
        <LastPost card={card} className="gap-x-1" />
      </Link>
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap group-hover:text-primaryBlue">
        open thread
        <RiArrowRightLine aria-hidden size={12} />
      </span>
    </div>
  )
})

const LastReplies = memo(function LastReplies({ card, onOpen }: { card: ThreadCard; onOpen: (src: string) => void }) {
  const last = card.last ?? []
  if (last.length === 0) return null
  const omitted = Math.max(0, card.replies - last.length)
  return (
    <div className={LIST_LAST}>
      {omitted > 0 && <span className="px-2 text-[11px] text-textTertiary">{`${counted(omitted, 'reply', 'replies')} omitted. click to view.`}</span>}
      {last.map((reply) => (
        <Reply key={reply.no} reply={reply} opAt={card.createdAt} onOpen={onOpen} />
      ))}
    </div>
  )
})

function DrawnRow({ card, color, words, onOpen }: DrawnCard & { color: string; onOpen: (src: string) => void }) {
  const whole = card.opText ?? card.excerpt
  const text = useMemo(() => (words && drawnLine(card, words, 'list')) || whole, [card, whole, words])
  return (
    <article
      className={cn(
        LIST_ROW,
        'group hover:border-secondaryStroke hover:bg-backgroundTertiary',
        card.sticky ? 'border-l-caution hover:border-l-caution' : 'border-l-secondaryStroke hover:border-l-[color:var(--board)]'
      )}
      style={{ ['--board' as string]: color }}
    >
      <Link
        to={`/board/${card.board}/${card.slug}`}
        preventScrollReset
        aria-label={card.subject || `no.${card.opNum}`}
        className="absolute inset-0 rounded-[inherit] outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
      />
      <div className={LIST_LEAD}>
        <Thumb src={card.thumb} video={card.video} size={LIST_THUMB} onOpen={onOpen} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 text-[13px] leading-[18px] max-md:gap-x-1.5">
            {card.subject && <span className="font-bold [overflow-wrap:anywhere]" style={{ color }}>{words ? <FoundText text={card.subject} words={words} anywhere /> : signPieces(card.subject)}</span>}
            <Name name={card.opName} />
            <time dateTime={new Date(card.createdAt).toISOString()} className={META}>
              {longStamp(card.createdAt)}
            </time>
            <No n={card.opNum} />
            {card.sticky && (
              <span className="inline-flex items-center gap-[3px] self-center rounded-control border border-caution/45 bg-background px-[5px] text-[11px] leading-4 text-caution">
                <RiPushpinLine aria-hidden size={10} />
                sticky
              </span>
            )}
            {card.closed && (
              <span className="inline-flex items-center gap-[3px] self-center rounded-control border border-decrease/45 bg-background px-[5px] text-[11px] leading-4 text-decrease">
                <RiLockLine aria-hidden size={10} />
                locked
              </span>
            )}
          </div>
          {text && <Words text={text} words={words} className={cn(LIST_TEXT, 'line-clamp-4 text-textPrimary max-md:line-clamp-3')} />}
          <Foot card={card} />
        </div>
      </div>
      <LastReplies card={card} onOpen={onOpen} />
    </article>
  )
}

export const ThreadRow = memo(DrawnRow, (was, now) => now.hidden || (was.card === now.card && was.color === now.color && was.words === now.words && was.onOpen === now.onOpen))
