import { RiChat3Line, RiImageLine } from '@remixicon/react'
import { Link } from 'react-router-dom'

import { BOARDS } from '@/contracts/model'
import { Tooltip } from '@/shared-components/Tooltip'
import { ago } from '@/utils/since'

const ROW =
  'flex min-w-0 flex-1 gap-3 rounded-control border border-transparent px-2 py-3 outline-none hover:border-primaryStroke focus-visible:border-primaryBlue'

export function StreamRow({
  href,
  board,
  at,
  now,
  subject,
  body,
  thumb,
  replies,
  images,
  note
}: {
  href: string
  board: string
  at: number
  now: number
  subject: string
  body: string
  thumb: { src: string; w?: number; h?: number } | null
  replies: number
  images: number
  note?: string
}) {
  const hue = BOARDS.find((item) => item.slug === board)?.hue ?? 0
  return (
    <li className="border-b border-primaryStroke">
      <Link to={href} className={ROW}>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-xs text-textTertiary">
            <span aria-hidden className="h-4 w-4 shrink-0 rounded-control" style={{ backgroundColor: `hsl(${hue} 42% 42%)` }} />
            <span className="font-semibold text-textSecondary">/{board}/</span>
            <Tooltip content={new Date(at).toLocaleString()}>
              <time dateTime={new Date(at).toISOString()} className="tabular-nums">
                {ago(new Date(at).toISOString(), now)}
              </time>
            </Tooltip>
            {note && <span>{note}</span>}
          </span>
          <span className="mt-1 block text-base font-semibold leading-snug text-textPrimary">{subject}</span>
          {body && <span className="mt-1 line-clamp-2 block text-sm leading-6 text-textSecondary">{body.replace(/\s+/g, ' ')}</span>}
          <span className="mt-2 flex items-center gap-3 text-xs text-textTertiary">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <RiChat3Line aria-hidden size={12} />
              {replies}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <RiImageLine aria-hidden size={12} />
              {images}
            </span>
          </span>
        </span>
        {thumb && (
          <span className="h-16 w-16 shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-background">
            <img src={thumb.src} alt="" width={thumb.w} height={thumb.h} className="h-full w-full object-cover" />
          </span>
        )}
      </Link>
    </li>
  )
}
