import { RiChat3Line } from '@remixicon/react'
import { Link } from 'react-router-dom'

import { boardMotion } from '@/app/board/catalog'
import { ago } from '@/utils/since'

const ROW =
  'flex min-w-0 flex-1 items-stretch gap-3 rounded-card border border-transparent px-2 py-3 outline-none hover:border-primaryStroke focus-visible:border-primaryBlue'

export function StreamRow({
  href,
  at,
  now,
  subject,
  body,
  thumb,
  replies,
  color
}: {
  href: string
  at: number
  now: number
  subject: string
  body: string
  thumb: { src: string; w?: number; h?: number } | null
  replies: number
  color?: string
}) {
  return (
    <li className="border-b border-primaryStroke last:border-b-0">
      <Link to={href} viewTransition={boardMotion() || undefined} preventScrollReset className={ROW}>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden className="h-5 w-5 shrink-0 rounded-avatar bg-primaryBlue" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold leading-snug" style={{ color: color ?? 'var(--text-primary)' }}>
              {subject}
            </span>
          </span>
          {body && <span className="mt-1 line-clamp-2 text-sm leading-6 text-textSecondary">{body.replace(/\s+/g, ' ')}</span>}
          <span className="mt-auto flex items-center justify-end gap-2 self-end pt-1 text-xs text-textTertiary">
            <span className="inline-flex items-center gap-1 tabular-nums" role="img" aria-label={`${replies} replies`}>
              <RiChat3Line aria-hidden size={12} />
              {replies}
            </span>
            <time dateTime={new Date(at).toISOString()} className="tabular-nums">
              {ago(new Date(at).toISOString(), now)}
            </time>
          </span>
        </span>
        {thumb && (
          <span className="h-16 w-16 shrink-0 self-end overflow-hidden rounded-card border border-primaryStroke bg-background">
            <img src={thumb.src} alt="" width={thumb.w} height={thumb.h} className="h-full w-full object-cover" />
          </span>
        )}
      </Link>
    </li>
  )
}
