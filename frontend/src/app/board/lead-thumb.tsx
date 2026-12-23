import { RiFilmLine, RiPlayFill } from '@remixicon/react'
import { useState } from 'react'

import { StillImage } from '@/app/board/still-image'
import { type ThumbSide, thumbSrc } from '@/infra/thumb'
import { cn } from '@/utils/cn'

const MARK = { sm: 'h-6 w-6', md: 'h-9 w-9' } as const
const ICON = { sm: 14, md: 20 } as const

export type LeadMark = keyof typeof MARK

export function PlayMark({ mark }: { mark: LeadMark }) {
  return (
    <span
      data-play-mark=""
      aria-hidden
      className={cn('pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-control border border-white/30 bg-black/70 text-white', MARK[mark])}
    >
      <RiPlayFill size={ICON[mark]} />
    </span>
  )
}

export function LeadThumb({
  src,
  video = false,
  side,
  mark = 'md',
  eager = false,
  onBroken,
  onDrawn,
  still = false,
  className
}: {
  src: string | null
  video?: boolean
  side?: ThumbSide
  mark?: LeadMark | null
  eager?: boolean
  onBroken?: (src: string) => void
  onDrawn?: (src: string) => void
  still?: boolean
  className?: string
}) {
  const [broken, setBroken] = useState<string | null>(null)
  const shown = src !== null && src !== broken ? src : null
  if (!shown && !video) return null
  const lost = () => {
    setBroken(shown)
    if (shown) onBroken?.(shown)
  }
  const drawn = () => {
    if (shown) onDrawn?.(shown)
  }
  const from = shown && side ? thumbSrc(shown, side) : shown
  return (
    <>
      {from && still ? (
        <StillImage key={from} src={from} eager={eager} onLoad={drawn} onError={lost} />
      ) : from ? (
        <img
          src={from}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={drawn}
          onError={lost}
          className={cn('h-full w-full object-cover', className)}
        />
      ) : (
        <span data-video-tile="" aria-hidden className="flex h-full w-full items-center justify-center bg-backgroundTertiary text-textTertiary">
          <RiFilmLine size={mark ? ICON[mark] + 8 : 12} />
        </span>
      )}
      {video && shown && mark && <PlayMark mark={mark} />}
    </>
  )
}
