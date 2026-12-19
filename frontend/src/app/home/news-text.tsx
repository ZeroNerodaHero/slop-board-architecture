import { RiLinkM } from '@remixicon/react'
import { useMemo } from 'react'

import { lineClass, parsePost, renderInline } from '@/app/board/post-format'
import { POST_LINK } from '@/app/board/quotes'
import { newsLinkShown } from '@/app/home/news-slug'
import { ExternalLink } from '@/shared-components/ExternalLink'
import { cn } from '@/utils/cn'

const INERT = {
  link: (_href: string, label: string, key: string) => (
    <span key={key} className="text-primaryBlue">
      {label}
    </span>
  ),
  bare: (text: string, key: string) => (
    <span key={key} className="text-primaryBlue">
      {text}
    </span>
  )
}

const INLINE = {
  link: (_href: string, label: string, key: string) => (
    <span key={key} className="text-primaryBlue underline underline-offset-2">
      {label}
    </span>
  ),
  bare: INERT.bare
}

const LIVE = {
  link: (href: string, label: string, key: string, host: string | null) => (
    <ExternalLink key={key} href={href} className={POST_LINK}>
      {label}
      {host && <span className="text-textTertiary">{` (${host})`}</span>}
    </ExternalLink>
  )
}

export function NewsPreview({ body, className, inline = false }: { body: string; className?: string; inline?: boolean }) {
  const lines = useMemo(() => parsePost(body).flat().filter((line) => line.parts.length > 0), [body])
  if (lines.length === 0) return null
  return (
    <span className={cn('block text-textSecondary', !inline && 'break-words', className)}>
      {lines.map((line, i) => (
        <span key={i} className={cn(inline ? 'mr-[1ch]' : 'block', lineClass(line))}>
          {renderInline(line.parts, inline ? INLINE : INERT, `${i}.`)}
        </span>
      ))}
    </span>
  )
}

export function NewsBody({ body }: { body: string }) {
  const paras = useMemo(() => parsePost(body, location.origin), [body])
  return (
    <div id="news-post-body" className="flex flex-col gap-3 break-words text-[15px] leading-relaxed text-textPrimary">
      {paras.map((para, i) => (
        <p key={i} className="whitespace-pre-wrap">
          {para.map((line, j) => (
            <span key={j} className={cn('block', lineClass(line))}>
              {renderInline(line.parts, LIVE, `${i}.${j}.`)}
            </span>
          ))}
        </p>
      ))}
    </div>
  )
}

export function NewsLinkMark({ href }: { href: string }) {
  return (
    <span className="flex min-w-0 max-w-[45%] shrink items-center gap-1 text-primaryBlue">
      <RiLinkM aria-hidden size={12} className="shrink-0" />
      <span className="truncate">{newsLinkShown(href)}</span>
    </span>
  )
}
