import { RiMultiImageLine } from '@remixicon/react'
import { useEffect, useState } from 'react'

import { BoardError, failureOf } from '@/app/board/failure'
import { type GallerySpot, spotAt, type ThreadShot } from '@/app/board/post-media'
import { Button } from '@/shared-components/Button'
import { RAIL_BUTTON, RAIL_ICON } from '@/shared-components/FriendsSkeleton'
import { MediaView } from '@/shared-components/MediaView'
import { BAR_BUTTON } from '@/shared-components/PhoneBar'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const AHEAD = 12

export function firstInView(shots: readonly ThreadShot[]): number {
  const top = document.getElementById('thread')?.getBoundingClientRect().top ?? 0
  const at = shots.findIndex(({ post }) => (document.getElementById(`p${post}-media`)?.getBoundingClientRect().bottom ?? -Infinity) > top + 1)
  return Math.max(0, at)
}

export function PicturesButton({ phone, onOpen }: { phone: boolean; onOpen: () => void }) {
  return (
    <Tooltip content="pictures" hideOnPress>
      <Button
        id="thread-pictures"
        size={phone ? 'sm' : 'md'}
        aria-label="pictures"
        aria-haspopup="dialog"
        onClick={(e) => {
          if (e.detail > 0) e.currentTarget.blur()
          onOpen()
        }}
        className={phone ? BAR_BUTTON : cn('flex', RAIL_BUTTON)}
      >
        <RiMultiImageLine aria-hidden size={phone ? 18 : RAIL_ICON} />
      </Button>
    </Tooltip>
  )
}

export function ThreadGallery({
  shots,
  start,
  rest,
  more,
  loadMore,
  onClose
}: {
  shots: readonly ThreadShot[]
  start: GallerySpot
  rest: boolean
  more: boolean
  loadMore: () => Promise<unknown>
  onClose: (spot?: GallerySpot) => void
}) {
  const [spot, setSpot] = useState(start)
  const [wants, setWants] = useState(false)
  const [stuck, setStuck] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const found = shots.findIndex((shot) => shot.key === spot.key)
  const at = found < 0 ? Math.min(spot.at, shots.length - 1) : found
  const next = shots[at + 1]
  const empty = shots.length === 0
  const near = shots.length - at <= AHEAD

  if (wants && (next || !rest)) {
    setWants(false)
    if (next) setSpot(spotAt(shots, at + 1))
  } else if (!empty && (at !== spot.at || shots[at]?.key !== spot.key)) setSpot(spotAt(shots, at, found < 0 ? undefined : spot.left))

  const load = (asked: boolean) =>
    void loadMore().then((err) => {
      setStuck(!!err)
      if (!err) return
      setWants(false)
      if (asked) setFailed(failureOf(err))
    })
  useEffect(() => {
    if (near && more) load(false)
  }, [near, more])
  useEffect(() => {
    if (empty) onClose()
  }, [empty])

  if (empty) return null
  return (
    <>
      <MediaView
        items={shots.map((shot) => shot.item)}
        at={at}
        loop={false}
        thumbs
        more={rest}
        left={spot.left}
        onStep={(by) => {
          const to = shots[at + by]
          setWants(!to && by > 0 && rest)
          if (to) setSpot(spotAt(shots, at + by))
          else if (by > 0 && stuck) {
            setStuck(false)
            load(true)
          }
        }}
        onClose={(left) => onClose(spotAt(shots, at, left))}
      />
      {failed && <BoardError id="pictures-failed" words={failed} onClose={() => setFailed(null)} />}
    </>
  )
}
