import { type ReactNode, useCallback, useEffect, useState } from 'react'

import { type LeadMark, LeadThumb } from '@/app/board/lead-thumb'
import { afterLoss, onPictureMoments } from '@/app/home/picture-moments'
import { firstTries, pictureDrawn, pictureLayers, pictureLost, triedAgain } from '@/app/home/picture-tries'
import { whyPictureGone } from '@/infra/kept-pictures'
import type { ThumbSide } from '@/infra/thumb'

export function usePictureRound(): number {
  const [round, setRound] = useState(0)
  const again = useCallback(() => setRound((was) => was + 1), [])
  useEffect(() => onPictureMoments(again), [again])
  return round
}

type Look = { side?: ThumbSide; mark: LeadMark | null; still: boolean; video?: boolean; className?: string }

type LayerProps = Look & { src: string; round: number; over: boolean; onLost: (src: string, since: number) => void; onDrawn: (src: string) => void }

function PictureLayer({ round, over, onLost, ...look }: LayerProps) {
  const [since] = useState(round)
  return (
    <span className={over ? 'absolute inset-0' : 'block h-full w-full'}>
      <LeadThumb {...look} eager={look.still} home={look.still} onBroken={(src) => onLost(src, since)} />
    </span>
  )
}

type Props = Look & { srcs: readonly string[]; round: number; near: boolean; spare?: ReactNode }

export function BoardPicture({ srcs, round, near, spare, mark, ...look }: Props) {
  const [tries, setTries] = useState(() => firstTries(round, srcs.length > 0 && srcs.every((src) => whyPictureGone(src) !== null)))
  if (tries.round !== round) setTries(triedAgain(tries, srcs, round))
  const shown = pictureLayers(tries, srcs)
  return (
    <>
      {shown.spare && spare}
      {near &&
        shown.layers.map(({ src, key }, at) => (
          <PictureLayer
            key={key}
            {...look}
            src={src}
            mark={shown.spare ? null : mark}
            round={round}
            over={shown.spare || at > 0}
            onLost={(lost, since) => {
              const then = afterLoss()
              setTries((was) => pictureLost(was, srcs, lost, since, then))
            }}
            onDrawn={(drawn) => setTries((was) => pictureDrawn(was, drawn))}
          />
        ))}
    </>
  )
}
