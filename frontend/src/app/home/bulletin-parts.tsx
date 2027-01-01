import { RiChat3Line, RiEyeLine } from '@remixicon/react'
import type { ReactNode, Ref } from 'react'

import { greenLine } from '@/app/board/catalog'
import type { Signs } from '@/shared-components/about/sign-font'
import { markedPieces } from '@/shared-components/direction-marks'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

export const LINE = 17
export const POST_BOX = 'flex min-h-0 min-w-0 flex-col gap-1 overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary px-2 py-2 font-code'
export const POST_TITLE = 'line-clamp-2 min-w-0 shrink-0 break-words font-semibold text-textPrimary'
export const HEAD_LINE = 'flex min-w-0 shrink-0 items-baseline gap-x-2 overflow-hidden whitespace-nowrap text-[11px] leading-4 text-textTertiary'
export const POST_TITLE_SMALL = 'text-[13px] leading-[18px]'

export function Words({ lines, breaks, signs }: { lines: string[]; breaks?: string; signs?: Signs }) {
  return lines.map((line, i) => (
    <span key={i} className={cn('block', greenLine(line) && 'text-increase', breaks)} style={{ minHeight: LINE }}>
      {line.split(/(>>\d+)/g).map((part, j) =>
        /^>>\d+$/.test(part) ? (
          <span key={j} className="text-primaryBlue">
            {part}
          </span>
        ) : (
          <span key={j}>{markedPieces(part, signs) || '\u00a0'}</span>
        )
      )}
    </span>
  ))
}

export interface PostHead {
  opNum: number | null
  board: string
  color?: string
  replies?: number
  views?: number
}

export function Head({ item }: { item: PostHead }) {
  return (
    <span className={HEAD_LINE}>
      {item.opNum !== null && <span className="text-textSecondary">{'0x' + item.opNum.toString(16).padStart(8, '0')}</span>}
      <span style={{ color: item.color }}>/{item.board}/</span>
      {item.replies !== undefined && (
        <Tooltip content={counted(item.replies, 'reply', 'replies')}>
          <span role="img" aria-label={counted(item.replies, 'reply', 'replies')} className="ml-auto inline-flex items-center gap-1 self-center tabular-nums">
            <RiChat3Line aria-hidden size={11} />
            {compactCount(item.replies)}
          </span>
        </Tooltip>
      )}
      {item.views !== undefined && (
        <Tooltip content={counted(item.views, 'view', 'views')}>
          <span role="img" aria-label={counted(item.views, 'view', 'views')} className="inline-flex items-center gap-1 self-center tabular-nums">
            <RiEyeLine aria-hidden size={11} />
            {compactCount(item.views)}
          </span>
        </Tooltip>
      )}
    </span>
  )
}

export function PictureFrame({ ref, children }: { ref?: Ref<HTMLSpanElement>; children: ReactNode }) {
  return <span ref={ref} className="relative block h-full w-full overflow-hidden rounded-card border border-primaryStroke">{children}</span>
}

export function PictureRow({ count, className, children }: { count: number; className?: string; children: ReactNode }) {
  return (
    <span className={cn('grid gap-1.5', className)} style={{ gridTemplateColumns: 'repeat(' + count + ', minmax(0, 1fr))' }}>
      {children}
    </span>
  )
}
