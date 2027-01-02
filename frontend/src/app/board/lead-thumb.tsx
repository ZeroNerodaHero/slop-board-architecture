import { RiFilmLine, RiPlayFill } from '@remixicon/react'

import { useLostPicture } from '@/app/board/lost-picture'
import { StillImage } from '@/app/board/still-image'
import { useCovered } from '@/infra/covered-pictures'
import type { PictureSize } from '@/infra/picture-size'
import { useRemoved } from '@/infra/removed-pictures'
import { useSmallCopy } from '@/infra/small-copy'
import { type Shape, type ThumbSide, thumbSrc } from '@/infra/thumb'
import { KeptImage } from '@/shared-components/KeptImage'
import { NsfwCover } from '@/shared-components/NsfwCover'
import { RemovedTile } from '@/shared-components/RemovedTile'
import { cn } from '@/utils/cn'

const MARK = { xs: 'h-4 w-4', sm: 'h-6 w-6', md: 'h-9 w-9' } as const
const ICON = { xs: 10, sm: 14, md: 20 } as const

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

export function RowThumb({ src, className }: { src: string; className?: string }) {
  const removed = useRemoved(src)
  const { cover, src: open } = useCovered(src)
  const small = open && thumbSrc(open, 160)
  const { asks, lost, drawn } = useLostPicture(removed ? null : small, true)
  if (removed) return <RemovedTile />
  if (cover !== null || small === null) return cover && <NsfwCover cover={cover} className={className} />
  return <KeptImage key={asks} src={small} onLoad={drawn} onError={lost} className={className} />
}

export function LeadThumb({
  src: whole,
  video = false,
  side,
  box,
  hint,
  mark = 'md',
  eager = false,
  home = false,
  onBroken,
  onDrawn,
  still = false,
  edge = false,
  className
}: {
  src: string | null
  video?: boolean
  side?: ThumbSide
  box?: PictureSize | null
  hint?: Shape
  mark?: LeadMark | null
  eager?: boolean
  home?: boolean
  onBroken?: (src: string) => void
  onDrawn?: (src: string) => void
  still?: boolean
  edge?: boolean | 'top'
  className?: string
}) {
  const removed = useRemoved(whole)
  const { cover, src } = useCovered(whole)
  const copy = useSmallCopy(removed ? null : src, side ? undefined : box, null, false, hint)
  const picture = useLostPicture(removed ? null : src && side ? thumbSrc(src, side) : copy.src, !onBroken)
  const early = !side && src !== null && copy.src === null
  const { shown: from, again } = picture
  if (removed) return <RemovedTile edge={!!edge} className={edge === 'top' ? 'rounded-t-card' : undefined} />
  if (cover !== null) return <NsfwCover cover={cover} className={className} />
  if (!from && !video) return null
  const lost = () => {
    if (!side && copy.lost()) return
    picture.lost()
    if (whole) onBroken?.(whole)
  }
  const drawn = () => {
    picture.drawn()
    if (whole) onDrawn?.(whole)
  }
  const tile = video && !early && (!from || again)
  return (
    <>
      {tile && (
        <span data-video-tile="" aria-hidden className="flex h-full w-full items-center justify-center bg-backgroundTertiary text-textTertiary">
          <RiFilmLine size={mark ? ICON[mark] + 8 : 12} />
        </span>
      )}
      {from && still ? (
        <StillImage key={`${picture.asks} ${from}`} src={from} eager={eager} home={home} onLoad={drawn} onError={lost} />
      ) : from ? (
        <KeptImage key={picture.asks} src={from} eager={eager} home={home} onLoad={drawn} onError={lost} className={cn(tile && 'absolute inset-0', className)} />
      ) : null}
      {video && (from || early) && !again && mark && <PlayMark mark={mark} />}
    </>
  )
}
