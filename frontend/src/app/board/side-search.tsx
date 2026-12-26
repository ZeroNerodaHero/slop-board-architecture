import { RiSearchLine } from '@remixicon/react'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'

import { setBoardQuery, useBoardQuery } from '@/app/board/board-search'
import { SMALL_SQUARE } from '@/app/board/catalog'
import { shouldIgnore } from '@/infra/save-shortcut'
import { SEARCH_LETTERS } from '@/infra/site-search'
import { buttonClassName } from '@/shared-components/Button'
import { SearchBox } from '@/shared-components/SearchBox'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const FIELD = 'board-search-side-bar'

export function SideSearch({ place, title }: { place: string; title: ReactNode }) {
  const words = useBoardQuery(place)
  const [open, setOpen] = useState(words !== '')
  const [pressed, setPressed] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const back = useRef(false)
  if (words && !open) setOpen(true)
  useLayoutEffect(() => {
    if (open && pressed) document.getElementById(FIELD)?.focus({ preventScroll: true })
    if (!open && back.current) button.current?.focus({ preventScroll: true })
    back.current = false
  }, [open, pressed])
  const close = (toButton: boolean) => {
    back.current = toButton
    setBoardQuery(place, '')
    setOpen(false)
    setPressed(false)
  }
  if (!open) {
    return (
      <>
        {title}
        <Tooltip content="search">
          <button
            ref={button}
            id={`${FIELD}-open`}
            type="button"
            aria-label="search"
            onClick={() => {
              setOpen(true)
              setPressed(true)
            }}
            className={buttonClassName('secondary', SMALL_SQUARE, 'sm')}
          >
            <RiSearchLine aria-hidden size={14} />
          </button>
        </Tooltip>
      </>
    )
  }
  return (
    <div className="flex h-7 min-w-0 flex-1 overflow-hidden">
      <div
        role="search"
        onMouseDown={(e) => {
          if (!(e.target instanceof HTMLInputElement)) e.preventDefault()
        }}
        onBlur={(e) => {
          if (!words && document.activeElement !== e.target && !e.currentTarget.contains(e.relatedTarget)) close(false)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e.nativeEvent)) return
          e.preventDefault()
          close(true)
        }}
        className={cn('flex w-full min-w-0', pressed && 'animate-side-search motion-reduce:animate-none')}
      >
        <SearchBox id={FIELD} label="search threads" value={words} onChange={(next) => setBoardQuery(place, next)} onClose={() => close(true)} maxLength={SEARCH_LETTERS} className="h-7" />
      </div>
    </div>
  )
}
