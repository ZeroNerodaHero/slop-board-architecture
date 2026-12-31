import { RiUserLine } from '@remixicon/react'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'

import { lineClass, parsePost, plainPost, POSTER_FROM, quoteIdsOf, renderInline } from '@/app/board/post-format'
import type { Post } from '@/contracts/model'
import { type Signs, signsIn } from '@/shared-components/about/sign-font'
import { clock, stamp } from '@/shared-components/ChatLine'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { markedPieces, signPieces } from '@/shared-components/direction-marks'
import { ExternalLink } from '@/shared-components/ExternalLink'
import { Face } from '@/shared-components/Face'
import { LinkWords } from '@/shared-components/LinkWords'
import { drawnWhole, textBound } from '@/shared-components/text-bound'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export const POST_LINK =
  'rounded-control text-primaryBlue underline-offset-2 [overflow-wrap:anywhere] [unicode-bidi:isolate] hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

export function PostLink({ href, label, host, signs }: { href: string; label: string; host: string | null; signs?: Signs }) {
  return (
    <ExternalLink href={href} from={POSTER_FROM} ugc data-site={new URL(href).hostname} className={POST_LINK}>
      <LinkWords text={label} host={host}>
        {markedPieces(label, signs)}
      </LinkWords>
    </ExternalLink>
  )
}

export function backlinkCounts(posts: Post[]): Map<number, number> {
  const counts = new Map<number, number>()
  for (const post of posts) {
    const ids = new Set(quoteIdsOf(post.text))
    ids.delete(post.id)
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

function previewText(text: string): string {
  return plainPost(text).replace(/\s+/g, ' ').trim().slice(0, 180)
}

export function PostText({
  text,
  known,
  onJump
}: {
  text: string
  known: ReadonlyMap<number, Post>
  onJump: (id: number) => void
}) {
  const [hover, setHover] = useState<{ id: number; top: number; left: number } | null>(null)
  const [sheet, setSheet] = useState<number | null>(null)
  const drawn = useMemo(() => drawnWhole(text), [text])
  const bound = useMemo(() => textBound(text), [text])
  const paras = useMemo(() => parsePost(bound?.text ?? text, location.origin), [bound, text])
  const signs = useMemo(() => signsIn(text), [text])
  const quote = (id: number, key: string) => <QuoteLink key={key} id={id} known={known} onJump={onJump} setHover={setHover} setSheet={setSheet} />
  const link = (href: string, label: string, key: string, host: string | null) => <PostLink key={key} href={href} label={label} host={host} signs={signs} />
  const words = paras.map((para, i) => (
    <p key={i} className="whitespace-pre-wrap">
      {para.map((line, j) => (
        <span key={j} className={cn('block', lineClass(line))}>
          {renderInline(line.parts, { link, quote, signs })}
        </span>
      ))}
    </p>
  ))
  return (
    <>
      {bound ? (
        <div ref={drawn} className={cn('flex flex-col gap-[0.5lh]', bound.className)} style={bound.style}>
          {words}
        </div>
      ) : (
        words
      )}
      {hover &&
        createPortal(
          <div
            className="pointer-events-none fixed z-[70] w-64 rounded-card border border-primaryStroke bg-backgroundSecondary p-2 text-xs text-textPrimary"
            style={{ top: hover.top, left: hover.left }}
          >
            <QuoteBody post={known.get(hover.id)} />
          </div>,
          document.body
        )}
      {sheet !== null && (
        <ConfirmDialog
          id="quote-sheet"
          title="quoted post"
          alone
          yes="close"
          onYes={() => setSheet(null)}
          onNo={() => setSheet(null)}
        >
          <div className={cn('w-full', known.has(sheet) ? 'text-left' : 'text-center')}>
            <QuoteBody post={known.get(sheet)} />
          </div>
        </ConfirmDialog>
      )}
    </>
  )
}

export function AuthorMark({ post }: { post: Post }) {
  if (post.author) return <Face name={post.author.name} version={post.author.avatar} className="h-5 w-5 shrink-0 rounded-avatar" />
  return (
    <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center text-decrease">
      <RiUserLine size={14} aria-hidden />
    </span>
  )
}

function QuoteBody({ post }: { post: Post | undefined }) {
  if (!post) return <p className="text-textTertiary">not loaded</p>
  return (
    <div>
      <div className="flex min-w-0 flex-nowrap items-baseline gap-1.5">
        <AuthorMark post={post} />
        <span className={cn('min-w-0 flex-1 truncate font-semibold', post.author ? 'text-textPrimary' : 'text-decrease')}>
          {post.author?.name ?? 'anonymous'}
        </span>
        <span className="inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap font-code text-xs text-textTertiary">
          {`no.${post.id}`}
          <Tooltip content={stamp(post.at)}>
            <time dateTime={new Date(post.at).toISOString()}>{clock(post.at)}</time>
          </Tooltip>
        </span>
      </div>
      {post.text && <p className="mt-1 line-clamp-6 whitespace-pre-wrap break-words text-sm text-textPrimary">{signPieces(previewText(post.text))}</p>}
    </div>
  )
}

function previewAt(id: number, el: HTMLElement) {
  const box = el.getBoundingClientRect()
  return { id, top: box.bottom + 6, left: Math.max(8, Math.min(box.left, window.innerWidth - 272)) }
}

function QuoteLink({
  id,
  known,
  onJump,
  setHover,
  setSheet
}: {
  id: number
  known: ReadonlyMap<number, Post>
  onJump: (id: number) => void
  setHover: (next: { id: number; top: number; left: number } | null) => void
  setSheet: (id: number) => void
}) {
  return (
    <button
      type="button"
      className="select-inherit rounded-control text-primaryBlue hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setHover(previewAt(id, e.currentTarget))
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setHover(null)
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) setHover(previewAt(id, e.currentTarget))
      }}
      onBlur={() => setHover(null)}
      onClick={() => {
        setHover(null)
        if (known.has(id) && !window.matchMedia('(hover: none)').matches) onJump(id)
        else setSheet(id)
      }}
    >
      {`>>${id}`}
    </button>
  )
}
