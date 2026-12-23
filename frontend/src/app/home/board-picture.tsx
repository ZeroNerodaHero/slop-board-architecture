import { type ReactNode, useCallback, useEffect, useState } from 'react'

import { type LeadMark, LeadThumb } from '@/app/board/lead-thumb'
import { firstTries, pictureDrawn, pictureLayers, pictureLost, triedAgain } from '@/app/home/picture-tries'
import type { ThumbSide } from '@/infra/thumb'

export function usePictureRound(): [number, () => void] {
  const [round, setRound] = useState(0)
  const again = useCallback(() => {
    if (navigator.onLine && document.visibilityState === 'visible') setRound((was) => was + 1)
  }, [])
  useEffect(() => {
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('online', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [again])
  return [round, again]
}

type Look = { side: ThumbSide; mark: LeadMark | null; still: boolean; video?: boolean }

type LayerProps = Look & { src: string; round: number; over: boolean; onLost: (src: string, since: number) => void; onDrawn: (src: string) => void }

function PictureLayer({ round, over, onLost, ...look }: LayerProps) {
  const [since] = useState(round)
  return (
    <span className={over ? 'absolute inset-0' : 'block h-full w-full'}>
      <LeadThumb {...look} onBroken={(src) => onLost(src, since)} />
    </span>
  )
}

type Props = Look & { srcs: readonly string[]; round: number; near: boolean; spare?: ReactNode }

export function BoardPicture({ srcs, round, near, spare, mark, ...look }: Props) {
  const [tries, setTries] = useState(() => firstTries(round))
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
            onLost={(lost, since) => setTries((was) => pictureLost(was, lost, since))}
            onDrawn={(drawn) => setTries((was) => pictureDrawn(was, drawn))}
          />
        ))}
    </>
  )
}
