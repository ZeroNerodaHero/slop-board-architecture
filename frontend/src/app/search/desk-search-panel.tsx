import { type MouseEvent, type RefObject, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'

import { Found, isLink, Yours } from '@/app/search/search-lists'
import { type Keyboard, watchKeyboard } from '@/infra/keyboard'
import { Bone } from '@/shared-components/Skeleton'
import { useStackedWindow } from '@/shared-components/useStackedWindow'
import { enoughToSearch } from '@/utils/found-words'

const GAP = 6
const EDGE = 8
const WIDTH = 440
const BONES = 4
const LIST = 'min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain'

const opensHere = (e: MouseEvent) => isLink(e) && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)

function Waiting() {
  return Array.from({ length: BONES }, (_, i) => (
    <div key={i} className="flex h-11 items-center px-3">
      <Bone className="h-3 w-full" />
    </div>
  ))
}

export function DeskSearchPanel({
  ref,
  box,
  place,
  words,
  board,
  onLeave
}: {
  ref: RefObject<HTMLDivElement | null>
  box: RefObject<HTMLElement | null>
  place: string
  words: string
  board: string | null
  onLeave: () => void
  onClose: () => void
}) {
  const searching = enoughToSearch(words)
  useStackedWindow(ref, 'site-search')
  useLayoutEffect(() => {
    const el = ref.current
    const field = box.current
    if (!el || !field) return
    let kb: Keyboard | null = null
    const put = () => {
      const { right, bottom } = field.getBoundingClientRect()
      const { clientWidth, clientHeight } = document.documentElement
      const foot = kb?.keyboard ? kb.top + kb.height : clientHeight
      const top = bottom + GAP
      el.style.top = `${top}px`
      el.style.right = `${clientWidth - right}px`
      el.style.width = `${Math.min(WIDTH, right - EDGE)}px`
      el.style.maxHeight = `${Math.max(0, foot - top - EDGE)}px`
    }
    put()
    const watch = new ResizeObserver(put)
    watch.observe(field)
    window.addEventListener('resize', put)
    window.addEventListener('scroll', put, true)
    const unwatch = watchKeyboard((now) => {
      kb = now
      put()
    })
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', put)
      window.removeEventListener('scroll', put, true)
      unwatch()
    }
  }, [ref, box])
  return createPortal(
    <div
      ref={ref}
      id="desk-search-panel"
      role="region"
      aria-label={searching ? 'search results' : 'your threads'}
      onClick={(e) => {
        if (opensHere(e)) onLeave()
      }}
      className="fixed flex flex-col overflow-hidden rounded-panel border border-secondaryStroke bg-background text-sm soft:px-1 bubble:px-1 has-[:is([data-search-found],[data-search-yours]):empty]:hidden"
    >
      {searching ? (
        <Found place={place} words={words} board={board} threadsOnly waiting={<Waiting />} className={LIST} />
      ) : (
        <Yours key={board} place={place} on board={board} className={LIST} />
      )}
    </div>,
    document.body
  )
}
