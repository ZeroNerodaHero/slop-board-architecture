import { RiUserLine } from '@remixicon/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { greenLine } from '@/app/board/catalog'
import type { Post } from '@/contracts/model'
import { clock, stamp } from '@/shared-components/ChatLine'
import { Face } from '@/shared-components/Face'
import { SHEET_DIALOG } from '@/shared-components/MobileSheet'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const QUOTE = />>(\d+)/g

export function backlinkCount(posts: Post[], id: number): number {
  const mark = `>>${id}`
  return posts.filter((post) => post.id !== id && post.text.includes(mark)).length
}

function previewText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180)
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
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const paras = text.split(/\n\n+/)
  useEffect(() => {
    const dialog = dialogRef.current
    if (sheet === null || !dialog) return
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [sheet])
  const quoted = sheet !== null ? known.get(sheet) : undefined
  return (
    <>
      {paras.map((para, i) => (
        <p key={i} className="whitespace-pre-wrap">
          {para.split('\n').map((line, j) => (
            <span key={j} className={cn('block', greenLine(line) && 'text-increase')}>
              {pieces(line, known, onJump, setHover, setSheet)}
            </span>
          ))}
        </p>
      ))}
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
        <dialog
          ref={dialogRef}
          className={cn(
            'w-[min(420px,calc(100vw-2rem))] rounded-panel border border-primaryStroke bg-backgroundSecondary p-4 text-textPrimary backdrop:bg-black/60',
            SHEET_DIALOG
          )}
          onClose={() => setSheet(null)}
        >
          <QuoteBody post={quoted} />
          <button
            type="button"
            className="mt-3 rounded-control border border-primaryStroke px-3 py-1 text-xs focus-visible:border-primaryBlue focus-visible:outline-none"
            onClick={() => dialogRef.current?.close()}
          >
            close
          </button>
        </dialog>
      )}
    </>
  )
}

export function AuthorMark({ post }: { post: Post }) {
  if (post.account) return <Face name={post.account.name} version={post.account.avatar} className="h-5 w-5 shrink-0 rounded-sm" />
  return (
    <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-decrease">
      <RiUserLine size={14} aria-hidden />
    </span>
  )
}

function QuoteBody({ post }: { post: Post | undefined }) {
  if (!post) return <p className="text-textTertiary">missing</p>
  return (
    <div>
      <div className="flex min-w-0 flex-nowrap items-baseline gap-1.5">
        <AuthorMark post={post} />
        <span className={cn('min-w-0 flex-1 truncate font-semibold', post.account ? 'text-textPrimary' : 'text-decrease')}>
          {post.account?.name ?? 'anonymous'}
        </span>
        <span className="inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap font-code text-xs text-textTertiary">
          {`No.${post.id}`}
          <Tooltip content={stamp(post.at)}>
            <time dateTime={new Date(post.at).toISOString()}>{clock(post.at)}</time>
          </Tooltip>
        </span>
      </div>
      {post.text && <p className="mt-1 line-clamp-6 whitespace-pre-wrap text-sm text-textPrimary">{previewText(post.text)}</p>}
    </div>
  )
}

function pieces(
  para: string,
  known: ReadonlyMap<number, Post>,
  onJump: (id: number) => void,
  setHover: (next: { id: number; top: number; left: number } | null) => void,
  setSheet: (id: number) => void
) {
  const out: ReactNode[] = []
  let at = 0
  for (const match of para.matchAll(QUOTE)) {
    const start = match.index ?? 0
    const id = Number(match[1])
    if (start > at) out.push(para.slice(at, start))
    out.push(
      <button
        key={`${start}-${id}`}
        type="button"
        className="text-primaryBlue hover:underline"
        onPointerEnter={(e) => {
          if (e.pointerType !== 'mouse') return
          const box = e.currentTarget.getBoundingClientRect()
          setHover({ id, top: box.bottom + 6, left: Math.max(8, Math.min(box.left, window.innerWidth - 272)) })
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setHover(null)
        }}
        onClick={() => {
          if (window.matchMedia('(hover: none)').matches) {
            setSheet(id)
            return
          }
          if (known.has(id)) onJump(id)
        }}
      >
        {`>>${id}`}
      </button>
    )
    at = start + match[0].length
  }
  if (at < para.length) out.push(para.slice(at))
  return out
}
