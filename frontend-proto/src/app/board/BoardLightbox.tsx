import { RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine } from '@remixicon/react'
import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

import type { PostImage } from '@/contracts/model'
import { SHEET_CLOSE, useSheetBack } from '@/shared-components/MobileSheet'
import { CHIP, CHIP_BUTTON, ControlTip } from '@/shared-components/VideoControls'
import { cn } from '@/utils/cn'

const EDGE = 3
const SPAN = 100 - 2 * EDGE
const PRESS = 'active:scale-[0.97] motion-reduce:active:scale-100'
const TOP_BUTTON = cn(CHIP_BUTTON, 'h-10 w-10 justify-center', PRESS)

interface BoardLightboxProps {
  items: PostImage[]
  at: number
  onStep?: (by: number) => void
  onClose: () => void
}

function LightboxDialog({ items, at, onStep, onClose }: BoardLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const pressedBeside = useRef(false)
  const many = items.length > 1 && !!onStep
  const item = items[at]

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    dialog.focus()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  const close = () => dialogRef.current?.close()
  useSheetBack(close)

  const beside = (target: EventTarget) => target instanceof Element && !target.closest('button, a, img')

  const ratio = item && item.w > 0 && item.h > 0 ? item.w / item.h : undefined

  return (
    <dialog
      ref={dialogRef}
      id="board-picture-view"
      tabIndex={-1}
      aria-label={many ? `image ${at + 1} of ${items.length}` : 'image'}
      onClose={onClose}
      onPointerDown={(e) => {
        pressedBeside.current = beside(e.target)
      }}
      onClick={(e) => {
        if (pressedBeside.current && beside(e.target)) close()
      }}
      onKeyDown={(e) => {
        if (!many || !onStep || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
        e.preventDefault()
        onStep(e.key === 'ArrowLeft' ? -1 : 1)
      }}
      className="fixed inset-0 m-0 hidden h-auto max-h-none w-auto max-w-none flex-col overflow-hidden border-0 bg-neutral-700/85 p-0 outline-none backdrop:bg-transparent open:flex [container-type:size]"
    >
      <div className="flex-1" />
      {item && (
        <img
          src={item.src}
          alt={item.alt}
          width={item.w}
          height={item.h}
          draggable={false}
          style={ratio === undefined ? undefined : { width: `min(${SPAN}cqw, calc(${SPAN}cqh * ${ratio}))` }}
          className="shrink-0 self-center rounded-card"
        />
      )}
      <div className="flex-1" />
      {item && (
        <span
          id="board-picture-meta"
          className={cn(
            CHIP,
            'pointer-events-none absolute left-3 top-3 inline-flex h-10 items-center gap-2 px-3 text-xs',
            many ? 'max-w-[calc(100%-10rem)]' : 'max-w-[calc(100%-5rem)]'
          )}
        >
          {item.alt && <span className="min-w-0 truncate font-semibold text-white">{item.alt}</span>}
          <span className="shrink-0 font-code tabular-nums text-white/75">
            {item.w} × {item.h}
          </span>
        </span>
      )}
      <button
        type="button"
        id="board-picture-close"
        aria-label="close"
        className={cn(TOP_BUTTON, 'absolute right-3 top-3', SHEET_CLOSE)}
        onClick={close}
      >
        <RiCloseLine aria-hidden size={24} />
      </button>
      {many && onStep && (
        <>
          <span
            id="board-picture-count"
            aria-hidden
            className={cn(CHIP, 'pointer-events-none absolute right-14 top-3 h-10 items-center px-3 text-sm font-semibold tabular-nums')}
          >
            {at + 1} / {items.length}
          </span>
          <button
            type="button"
            id="board-picture-prev"
            aria-label="previous"
            className={cn(CHIP_BUTTON, 'group/control absolute left-3 top-1/2 h-12 w-12 -translate-y-1/2 justify-center', PRESS)}
            onClick={() => onStep(-1)}
          >
            <RiArrowLeftSLine aria-hidden size={32} />
            <ControlTip at="above-left">previous</ControlTip>
          </button>
          <button
            type="button"
            id="board-picture-next"
            aria-label="next"
            className={cn(CHIP_BUTTON, 'group/control absolute right-3 top-1/2 h-12 w-12 -translate-y-1/2 justify-center', PRESS)}
            onClick={() => onStep(1)}
          >
            <RiArrowRightSLine aria-hidden size={32} />
            <ControlTip at="above-right">next</ControlTip>
          </button>
        </>
      )}
    </dialog>
  )
}

export function BoardLightbox(props: BoardLightboxProps) {
  if (typeof document === 'undefined') return null
  return createPortal(<LightboxDialog {...props} />, document.body)
}
