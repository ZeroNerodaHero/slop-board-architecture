import { RiImageLine } from '@remixicon/react'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'

import { REPLY_GAP, type ReplyFit, replyFit, replyNumber, type ReplyRow } from '@/app/home/bulletin-service'
import { RowText } from '@/shared-components/RowText'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const NUMBER_INK = 'color-mix(in srgb, rgb(var(--primary-color)) 80%, rgb(var(--text-primary)))'
const GREEN_BAR = "italic before:mr-1.5 before:inline-block before:h-2.5 before:w-0.5 before:bg-increase before:align-[-1px] before:content-['']"

function Row({ reply, line, round }: { reply: ReplyRow; line: number; round: boolean }) {
  return (
    <span className={cn('relative flex items-center gap-[7px] odd:bg-backgroundTertiary even:bg-background', round ? 'px-[5px]' : 'px-1.5')} style={{ height: line, lineHeight: line + 'px' }}>
      <span className="sr-only">reply</span>
      <span className="shrink-0 font-code text-[10px] tracking-[0.02em]" style={{ color: NUMBER_INK }}>
        {replyNumber(reply.id)}
      </span>
      <span className={cn('min-w-0 flex-1 truncate text-textSecondary', reply.green && GREEN_BAR)}>
        <RowText text={reply.text} />
      </span>
      {reply.picture ? (
        <Tooltip content="picture">
          <span role="img" aria-label="picture" className="inline-flex shrink-0 text-textTertiary">
            <RiImageLine aria-hidden size={11} />
          </span>
        </Tooltip>
      ) : null}
    </span>
  )
}

export function ReplyText({ own, replies, line, round = false, className }: { own: ReactNode; replies: ReplyRow[]; line: number; round?: boolean; className?: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const words = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState<ReplyFit>({ rows: 0, ownMax: null })
  const hasOwn = own !== null
  const count = replies.length
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const text = words.current
      const next = replyFit({
        box: el.getBoundingClientRect().height,
        own: text ? text.getBoundingClientRect().height : 0,
        ownLine: (text && parseFloat(getComputedStyle(text).lineHeight)) || line,
        line,
        count
      })
      setFit((was) => (was.rows === next.rows && was.ownMax === next.ownMax ? was : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    if (words.current) watch.observe(words.current)
    return () => watch.disconnect()
  }, [line, count, hasOwn])
  const fade = !round && fit.ownMax !== null ? 'linear-gradient(to bottom, black calc(100% - ' + line * 1.5 + 'px), transparent)' : undefined
  return (
    <span ref={box} className={cn('block min-h-0 min-w-0 flex-1 overflow-hidden break-words', round && '-mx-1 px-1', className)}>
      {hasOwn ? (
        <span className="block overflow-hidden" style={{ maxHeight: fit.ownMax ?? undefined, maskImage: fade, WebkitMaskImage: fade }}>
          <span ref={words} className="block">
            {own}
          </span>
        </span>
      ) : null}
      {fit.rows > 0 ? (
        <span className={cn('block overflow-hidden', round && '-mx-1 rounded-[min(var(--r-card),5px)]')} style={{ marginTop: hasOwn ? REPLY_GAP : 0 }}>
          {replies.slice(0, fit.rows).map((reply) => (
            <Row key={reply.id} reply={reply} line={line} round={round} />
          ))}
        </span>
      ) : null}
    </span>
  )
}
