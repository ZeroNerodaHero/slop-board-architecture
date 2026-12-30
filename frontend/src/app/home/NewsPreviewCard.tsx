import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'

import { newsDayYear } from '@/app/home/news-log'
import { NewsStart } from '@/app/home/news-text'
import type { SiteNewsPost } from '@/contracts/get-site-news'
import { roomLeft } from '@/shared-components/preview-size'
import { PreviewBox, PreviewCard, PreviewHead, PreviewTitle } from '@/shared-components/PreviewCard'
import { TIP_EDGE, TIP_GAP, type TooltipAt } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const SIDES: TooltipAt[] = ['left', 'bottom', 'top']
const SOFT_END = '[mask-image:linear-gradient(to_bottom,black_calc(100%-2rem),transparent)]'

function roomAt(row: HTMLElement) {
  const { clientWidth, clientHeight } = document.documentElement
  const { left = 0, top = 0, bottom = 0 } = row.firstElementChild?.getBoundingClientRect() ?? {}
  return roomLeft({ left, top, bottom }, { width: clientWidth, height: clientHeight }, TIP_GAP, TIP_EDGE)
}

function NewsPreview({ post, row }: { post: SiteNewsPost; row: HTMLElement }) {
  const [room] = useState(() => roomAt(row))
  const [cut, setCut] = useState(false)
  const words = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = words.current
    if (el) setCut(el.scrollHeight > el.clientHeight + 1)
  }, [room, post.title, post.body])
  return (
    <PreviewBox room={room}>
      <PreviewHead>{newsDayYear(post.publishedAt)}</PreviewHead>
      <PreviewTitle>{post.title}</PreviewTitle>
      {post.body.trim() && (
        <span ref={words} data-part="words" className={cn('block max-h-48 min-h-0 overflow-hidden', cut && SOFT_END)}>
          <NewsStart body={post.body} />
        </span>
      )}
    </PreviewBox>
  )
}

export function NewsPreviewCard({ post, off, children }: { post: SiteNewsPost; off: boolean; children: ReactNode }) {
  return (
    <PreviewCard content={!off && ((row) => <NewsPreview post={post} row={row} />)} sides={SIDES}>
      {children}
    </PreviewCard>
  )
}
