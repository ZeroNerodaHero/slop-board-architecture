import { RiVideoOnLine } from '@remixicon/react'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'

import { type LeadMark, PlayMark } from '@/app/board/lead-thumb'
import type { Shot } from '@/app/board/picked-video'
import type { ChatVideo } from '@/infra/chat-video'
import type { MediaItem } from '@/infra/media-gallery'
import { MediaView } from '@/shared-components/MediaView'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export function ShotFace({ shot, mark, busy = null, className }: { shot: Shot; mark: LeadMark; busy?: string | null; className: string }) {
  const [lost, setLost] = useState<string | null>(null)
  const frame = shot.frame === lost ? null : shot.frame
  return (
    <>
      {frame ? (
        <img src={frame} alt="" draggable={false} onError={() => setLost(frame)} className={cn('object-cover', className, shot.word === 're-add' && 'opacity-40')} />
      ) : shot.play ? (
        <video src={shot.play.id} muted playsInline preload="metadata" className={cn('object-cover', className)} />
      ) : (
        <span aria-hidden className="flex h-full w-full items-center justify-center pb-7 text-textSecondary">
          <RiVideoOnLine size={24} />
        </span>
      )}
      {shot.play && !busy && <PlayMark mark={mark} />}
      {busy && (
        <span data-shot-word="" role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/60 text-[10px] font-semibold leading-3 text-white">
          <span className="motion-safe:animate-pulse">{busy}</span>
        </span>
      )}
      {!busy && shot.word && (
        <span
          data-shot-word=""
          className={cn(
            'pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 py-0.5 text-center font-code text-[10px] leading-[normal]',
            shot.word === 're-add' ? 'text-decrease' : 'text-textPrimary'
          )}
        >
          {shot.word}
        </span>
      )}
    </>
  )
}

export function PlayButton({ id, shot, onPlay }: { id: string; shot: Shot; onPlay: () => void }) {
  if (!shot.play) return null
  return (
    <Tooltip content="play video">
      <button
        id={id}
        type="button"
        aria-label="play video"
        onClick={onPlay}
        className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue max-md:h-10 max-md:w-10"
      />
    </Tooltip>
  )
}

export function PickedPlayer({ video, onClose }: { video: ChatVideo; onClose: () => void }) {
  const items = useMemo((): MediaItem[] => [{ kind: 'video', video }], [video])
  return createPortal(<MediaView items={items} at={0} onClose={onClose} />, document.body)
}
