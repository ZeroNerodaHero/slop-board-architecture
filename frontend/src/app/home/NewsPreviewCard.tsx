import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'

import { newsDayYear } from '@/app/home/news-log'
import type { SiteNewsPicture, SiteNewsPost } from '@/contracts/get-site-news'
import { savesData, whenIdle } from '@/infra/spare-time'
import { lazyPart } from '@/shared-components/lazy-part'
import { roomLeft } from '@/shared-components/preview-size'
import { PreviewBox, PreviewCard, PreviewHead, PreviewTitle } from '@/shared-components/PreviewCard'
import { TIP_EDGE, TIP_GAP, type TooltipAt } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const SIDES: TooltipAt[] = ['left', 'bottom', 'top']
const MOUSE = '(hover: hover) and (pointer: fine)'

const SOFT_END = '[mask-image:linear-gradient(to_bottom,black_calc(100%-2rem),transparent)]'

const Words = lazyPart(() => import('@/app/home/NewsStart').then((m) => ({ default: m.NewsStart })), 'quiet')

const NONE: readonly SiteNewsPicture[] = []

const bring = () => Words.load().catch(() => undefined)

export function useNewsPreviewAhead() {
  useEffect(() => {
    if (Words.here() || savesData() || !window.matchMedia(MOUSE).matches) return
    let stop = () => {}
    const wait = () => {
      stop = whenIdle(() => void bring())
    }
    if (document.readyState === 'complete') wait()
    else window.addEventListener('load', wait, { once: true })
    return () => {
      window.removeEventListener('load', wait)
      stop()
    }
  }, [])
}

function roomAt(row: HTMLElement) {
  const { clientWidth, clientHeight } = document.documentElement
  const { left = 0, top = 0, bottom = 0 } = row.firstElementChild?.getBoundingClientRect() ?? {}
  return roomLeft({ left, top, bottom }, { width: clientWidth, height: clientHeight }, TIP_GAP, TIP_EDGE)
}

function NewsPreview({ post, row }: { post: SiteNewsPost; row: HTMLElement }) {
  const [room] = useState(() => roomAt(row))
  const [cut, setCut] = useState(false)
  const words = useRef<HTMLSpanElement>(null)
  const pictures = post.images ?? NONE
  useLayoutEffect(() => {
    const el = words.current
    if (el) setCut(el.scrollHeight > el.clientHeight + 1)
  }, [room, post.title, post.body, post.images])
  return (
    <PreviewBox room={room}>
      <PreviewHead>{newsDayYear(post.publishedAt)}</PreviewHead>
      <PreviewTitle>{post.title}</PreviewTitle>
      {(post.body.trim() || pictures.length > 0) && (
        <span ref={words} data-part="words" className={cn('block min-h-0 overflow-hidden', pictures.length > 0 ? 'max-h-80' : 'max-h-48', cut && SOFT_END)}>
          <Words body={post.body} pictures={pictures} />
        </span>
      )}
    </PreviewBox>
  )
}

export function NewsPreviewCard({ post, off, children }: { post: SiteNewsPost; off: boolean; children: ReactNode }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const ask = () => {
    if (!Words.here()) void bring().then(redraw)
  }
  return (
    <span
      className="contents"
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') ask()
      }}
      onFocus={(e) => {
        if (e.target.matches(':focus-visible')) ask()
      }}
    >
      <PreviewCard content={!off && ((row) => (Words.here() ? <NewsPreview post={post} row={row} /> : null))} sides={SIDES}>
        {children}
      </PreviewCard>
    </span>
  )
}
