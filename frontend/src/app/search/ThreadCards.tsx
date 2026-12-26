import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { BoardPicture, usePictureRound } from '@/app/home/board-picture'
import { textOf } from '@/app/search/found-text'
import { CARD_MARK, Marked } from '@/app/search/Marked'
import { placeOf } from '@/infra/my-threads'
import type { FoundThread } from '@/infra/site-search'
import { unreadText } from '@/infra/unread'
import { cn } from '@/utils/cn'
import { foundLine } from '@/utils/found-words'

const NARROW_LEAD = 10

const HEADING = 'flex h-8 items-center border-b border-secondaryStroke px-3 font-code text-[11px] leading-none text-textTertiary'

type CardThread = FoundThread & { unread?: number }

type Size = 'lone' | 'wide' | 'half' | 'mini'

const PICTURE: Record<Size, string> = { lone: 'h-[206px]', wide: 'h-40', half: 'h-40', mini: 'h-[104px]' }
const QUOTE: Record<Size, string> = {
  lone: 'px-3.5 py-[13px] text-[15px] leading-[22px]',
  wide: 'px-3.5 py-[13px] text-[15px] leading-[22px]',
  half: 'px-3 py-[11px] text-sm leading-[19px]',
  mini: 'px-3 py-[11px] text-sm leading-[19px]'
}
const QUOTE_LINES: Record<Size, string> = { lone: 'line-clamp-[8]', wide: 'line-clamp-6', half: 'line-clamp-[7]', mini: 'line-clamp-4' }
const SUBJECT: Record<Size, string> = {
  lone: 'line-clamp-2 text-[15px] leading-5',
  wide: 'line-clamp-2 text-[15px] leading-5',
  half: 'line-clamp-2 h-[38px] text-sm leading-[19px]',
  mini: 'line-clamp-2 h-[38px] text-sm leading-[19px]'
}

function Card({ thread, words, bare, size, right }: { thread: CardThread; words: string; bare: boolean; size: Size; right: boolean }) {
  const round = usePictureRound()
  const { board, hue, subject, archived, thumb = null, video = false, no, unread = 0 } = thread
  const small = size === 'half' || size === 'mini'
  const text = textOf(thread)
  const line = small && typeof thread.line === 'string' ? foundLine(text, words, NARROW_LEAD) : text
  const pictured = thumb !== null || video
  const quote = (
    <span data-quote="" className={cn('absolute inset-0 overflow-hidden bg-backgroundSecondary text-textSecondary', QUOTE[size])}>
      <Marked text={text || subject} words={words} mark={CARD_MARK} className={cn('[overflow-wrap:anywhere]', QUOTE_LINES[size])} />
    </span>
  )
  return (
    <li className={cn('min-w-0', !small && 'col-span-2')}>
      <Link
        to={`/board/${placeOf(thread)}`}
        data-card={size}
        className={cn(
          'block rounded-card hover:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue',
          !small ? 'px-3 pb-2.5 pt-3' : right ? 'pb-3 pl-1.5 pr-3 pt-1' : 'pb-3 pl-3 pr-1.5 pt-1'
        )}
      >
        <span className={cn('relative block overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary', PICTURE[size])}>
          {thumb !== null ? (
            <BoardPicture
              srcs={[thumb]}
              round={round}
              near
              side={small ? 320 : undefined}
              video={video}
              mark="sm"
              still={false}
              spare={quote}
              className={archived ? 'opacity-55' : undefined}
            />
          ) : video ? (
            <LeadThumb src={null} video mark="sm" />
          ) : (
            quote
          )}
        </span>
        <span className={cn('grid gap-x-2.5 pt-2', small ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)_auto]')}>
          {subject ? (
            <span className={cn('min-w-0', archived ? 'text-textSecondary' : 'text-textPrimary')}>
              <Marked text={subject} words={words} mark={CARD_MARK} className={cn('font-bold [overflow-wrap:anywhere]', SUBJECT[size])} />
            </span>
          ) : (
            <span className={cn(SUBJECT[size], 'font-code text-[13px] font-medium leading-5 text-textSecondary')}>{no ? `no.${no}` : ''}</span>
          )}
          <span
            data-line=""
            className={cn(
              'col-start-1 min-h-[18px] min-w-0 text-textSecondary',
              size === 'mini' ? 'text-xs leading-[18px]' : 'text-[13px] leading-[18px]',
              size === 'lone' ? 'line-clamp-3 [overflow-wrap:anywhere]' : 'truncate'
            )}
          >
            {!bare && (
              <span className={cn('mr-1.5 font-code font-semibold leading-none', size === 'mini' ? 'text-[11px]' : 'text-xs')} style={{ color: boardColor(hue) }}>
                /{board}/
              </span>
            )}
            {pictured && <Marked text={line} words={words} mark={CARD_MARK} />}
          </span>
          <span
            className={cn(
              'flex font-code text-[10.5px] tabular-nums leading-5 text-textTertiary',
              small ? 'mt-0.5 items-center gap-1.5' : 'col-start-2 row-span-2 row-start-1 flex-col items-end gap-0.5'
            )}
          >
            <Ago short at={thread.at} />
            {unread > 0 && <span data-unread={unread} className="font-semibold text-primaryBlue">{`${unreadText(unread)} new`}</span>}
            {archived && <span className="rounded-bubble-join border border-secondaryStroke px-[5px] leading-[15px]">archive</span>}
          </span>
        </span>
      </Link>
    </li>
  )
}

function sizeOf(at: number, count: number, growing: boolean, few: boolean): Size {
  if (few) return at === count - 1 && count % 2 === 1 ? 'wide' : 'mini'
  if (count === 1 && !growing) return 'lone'
  if (at === 0 || (at === count - 1 && count % 2 === 0)) return 'wide'
  return at < 3 ? 'half' : 'mini'
}

export interface Between {
  key: string
  after: number
  node: ReactNode
}

export function ThreadCards({
  name,
  title,
  threads,
  words = '',
  bare = false,
  growing = false,
  few = false,
  headed = false,
  between = []
}: {
  name: string
  title: string
  threads: CardThread[]
  words?: string
  bare?: boolean
  growing?: boolean
  few?: boolean
  headed?: boolean
  between?: Between[]
}) {
  if (threads.length === 0) return null
  const shown = growing && threads.length % 2 === 0 ? threads.slice(0, -1) : threads
  return (
    <section aria-label={title} data-found={name}>
      {headed && <h2 className={HEADING}>{title}</h2>}
      <ul className="grid grid-cols-2 pb-1">
        {shown.flatMap((thread, i) => [
          <Card key={placeOf(thread)} thread={thread} words={words} bare={bare} size={sizeOf(i, shown.length, growing, few)} right={few ? i % 2 === 1 : i % 2 === 0} />,
          ...between
            .filter(({ after }) => Math.min(after, shown.length) === i + 1)
            .map(({ key, node }) => (
              <li key={key} className="col-span-2 min-w-0">
                {node}
              </li>
            ))
        ])}
      </ul>
    </section>
  )
}
