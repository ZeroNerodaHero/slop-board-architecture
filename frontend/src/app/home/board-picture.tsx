import { type ReactNode, useState } from 'react'

import { type LeadMark, LeadThumb } from '@/app/board/lead-thumb'
import { useBoardPictureBack } from '@/app/board/lost-picture'
import { firstTries, pictureBack, pictureDrawn, pictureLayers, pictureLost, picturePassed, picturesWaited } from '@/app/home/picture-tries'
import { isCovered, useCoveredPictures } from '@/infra/covered-pictures'
import { whyPictureGone } from '@/infra/kept-pictures'
import { isRemoved, useRemovedPictures } from '@/infra/removed-pictures'
import { type ThumbSide, thumbSrc } from '@/infra/thumb'
import { RemovedTile } from '@/shared-components/RemovedTile'

type Look = { side?: ThumbSide; mark: LeadMark | null; still: boolean; video?: boolean; className?: string }

type LayerProps = Look & { src: string; over: boolean; onLost: (src: string) => void; onDrawn: (src: string) => void }

function PictureLayer({ over, onLost, ...look }: LayerProps) {
  return (
    <span className={over ? 'absolute inset-0' : 'block h-full w-full'}>
      <LeadThumb {...look} eager={look.still} home={look.still} onBroken={onLost} />
    </span>
  )
}

function Waiting({ src, onBack, onPassed }: { src: string; onBack: () => void; onPassed: () => void }) {
  useBoardPictureBack(src, onBack, onPassed)
  return null
}

type Props = Look & { srcs: readonly string[]; near: boolean; spare?: ReactNode }

export function BoardPicture({ srcs: every, spare, ...look }: Props) {
  useRemovedPictures()
  useCoveredPictures()
  const srcs = every.filter((src) => !isRemoved(src))
  const [first] = srcs
  if (first !== undefined && isCovered(first)) return <LeadThumb src={first} className={look.className} />
  return every.length > 0 && srcs.length === 0 ? <RemovedTile /> : <ShownPicture srcs={srcs} spare={spare} {...look} />
}

function ShownPicture({ srcs, near, spare, mark, ...look }: Props) {
  const [tries, setTries] = useState(() => firstTries(srcs.length > 0 && srcs.every((src) => whyPictureGone(src) !== null)))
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
            over={shown.spare || at > 0}
            onLost={(lost) => {
              const hidden = document.visibilityState !== 'visible'
              setTries((was) => pictureLost(was, srcs, lost, hidden))
            }}
            onDrawn={(drawn) => setTries((was) => pictureDrawn(was, drawn))}
          />
        ))}
      {near &&
        picturesWaited(tries, srcs).map((src) => (
          <Waiting
            key={`wait ${src}`}
            src={look.side ? thumbSrc(src, look.side) : src}
            onBack={() => setTries((was) => pictureBack(was, srcs, src))}
            onPassed={() => setTries((was) => picturePassed(was, srcs, src))}
          />
        ))}
    </>
  )
}
