import { RiChat3Line, RiEyeLine } from '@remixicon/react'
import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'

import { greenLine } from '@/app/board/catalog'
import { LeadThumb } from '@/app/board/lead-thumb'
import { BulletinGrid, BulletinOutline, placeStyle } from '@/app/home/bulletin-frame'
import { ReplyText } from '@/app/home/bulletin-replies'
import { bodyOf, type BulletinItem, type CardBody, gallery, isStill, type Placement, posterHeight, replyGap } from '@/app/home/bulletin-service'
import { useBulletinLayout } from '@/app/home/bulletin-window'
import { useIsMobile } from '@/infra/mobile'
import { useBox } from '@/infra/small-copy'
import type { Signs } from '@/shared-components/about/sign-font'
import { markedPieces, signPieces, useSigns } from '@/shared-components/direction-marks'
import { OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const GAP = 6

const BOX =
  'flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-none border border-primaryStroke bg-backgroundSecondary outline-none hover:border-secondaryStroke focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function Words({ lines, lineH, breaks, signs }: { lines: string[]; lineH: number; breaks?: string; signs?: Signs }) {
  return lines.map((line, i) => (
    <span key={i} className={cn('block', greenLine(line) && 'text-increase', breaks)} style={{ minHeight: lineH }}>
      {markedPieces(line, signs) || '\u00a0'}
    </span>
  ))
}

function Lines({ lines, lineH, signs, className }: { lines: string[]; lineH: number; signs?: Signs; className?: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState<{ rows: number; cut: boolean } | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const rows = Math.floor(el.clientHeight / lineH)
      const inner = el.firstElementChild
      const cut = inner ? inner.scrollHeight > rows * lineH + 1 : false
      setFit((was) => (was && was.rows === rows && was.cut === cut ? was : { rows, cut }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [lineH, lines])
  if (lines.length === 0) return null
  const fade = fit?.cut ? 'linear-gradient(to bottom, black calc(100% - ' + lineH * 1.5 + 'px), transparent)' : undefined
  return (
    <span ref={box} className="block min-h-0 min-w-0 flex-1 overflow-hidden">
      <span
        className={cn('block min-w-0 overflow-hidden break-words', className)}
        style={{ maxHeight: fit ? fit.rows * lineH : undefined, maskImage: fade, WebkitMaskImage: fade, visibility: fit && fit.rows === 0 ? 'hidden' : undefined }}
      >
        <Words lines={lines} lineH={lineH} signs={signs} />
      </span>
    </span>
  )
}

function BodyText({ body, breaks, signs, lineH, className }: { body: CardBody; breaks?: string; signs?: Signs; lineH: number; className: string }) {
  if (!body.replies.length) return <Lines lines={body.own} lineH={lineH} signs={signs} className={cn(className, breaks)} />
  return <ReplyText own={body.own.length ? <Words lines={body.own} lineH={lineH} signs={signs} breaks={breaks} /> : null} replies={body.replies} line={lineH} className={className} />
}

function Pic({ src, className, style, lead = false, video = false }: { src: string; className?: string; style?: CSSProperties; lead?: boolean; video?: boolean }) {
  const phone = useIsMobile()
  const frame = useRef<HTMLSpanElement>(null)
  const box = useBox(frame)
  return (
    <span ref={frame} className={cn('relative block shrink-0 overflow-hidden border border-primaryStroke bg-backgroundTertiary', className)} style={style}>
      <LeadThumb src={src} box={box} video={video} eager={lead || !phone} home />
    </span>
  )
}

function Counts({ item, className }: { item: BulletinItem; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-baseline gap-2 overflow-hidden whitespace-nowrap font-code text-[10px] leading-4 text-textTertiary', className)}>
      <span style={{ color: item.color }}>/{item.board}/</span>
      <Tooltip content={counted(item.replies, 'reply', 'replies')}>
        <span role="img" aria-label={counted(item.replies, 'reply', 'replies')} className="inline-flex items-center gap-1 self-center text-textSecondary">
          <RiChat3Line aria-hidden size={10} className="text-textTertiary" />
          {compactCount(item.replies)}
        </span>
      </Tooltip>
      <Tooltip content={counted(item.views, 'view', 'views')}>
        <span role="img" aria-label={counted(item.views, 'view', 'views')} className="inline-flex items-center gap-1 self-center text-textSecondary">
          <RiEyeLine aria-hidden size={10} className="text-textTertiary" />
          {compactCount(item.views)}
        </span>
      </Tooltip>
    </span>
  )
}

function Strip({ item, pics, count, className, style }: { item: BulletinItem; pics: string[]; count: number; className?: string; style?: CSSProperties }) {
  const shown = pics.slice(0, Math.max(1, count))
  return (
    <span className={cn('grid min-h-0 min-w-0 gap-1.5 overflow-hidden', className)} style={{ ...style, gridTemplateColumns: 'repeat(' + shown.length + ', minmax(0, 1fr))' }}>
      {shown.map((pic, i) => (
        <Pic key={pic} src={pic} lead={i === 0} video={isStill(item, pic)} className="h-full w-full" />
      ))}
    </span>
  )
}

const Display = memo(function Display({ item, place, w, h }: { item: BulletinItem; place: Placement; w: number; h: number }) {
  const pics = gallery(item)
  const body = bodyOf(item)
  const signs = useSigns(item.said)
  const banner = place.rowSpan === 1
  const tall = !banner && h > w * 0.9
  const pad = 18
  const subjectLines = item.subject.length > (banner || !tall ? 48 : 26) ? 2 : 1
  const textH = h - pad - 36 - subjectLines * 24 - 6
  const sideCount = Math.max(1, Math.min(pics.length, Math.floor(textH / 110)))
  const topH = Math.round(Math.min(h * 0.5, w * 0.62))
  const topCount = Math.max(1, Math.min(pics.length, Math.floor(w / 150)))
  return (
    <Link to={'/board/' + item.board + '/' + item.slug} className={cn(BOX, 'border-2')} data-size={place.size}>
      <span className="flex shrink-0 items-baseline justify-between gap-2 border-b border-primaryStroke px-2 py-0.5 font-code text-[10px] leading-4 text-textTertiary">
        <span style={{ color: item.color }}>/{item.board}/</span>
      </span>
      <span className={cn('flex min-h-0 flex-1 gap-3 overflow-hidden p-2', tall ? 'flex-col' : 'flex-row')}>
        {pics.length && tall ? <Strip item={item} pics={pics} count={topCount} className="w-full shrink-0" style={{ height: topH }} /> : null}
        {pics.length && !tall ? (
          <span className="grid h-full w-[40%] shrink-0 gap-1.5 overflow-hidden" style={{ gridTemplateRows: 'repeat(' + sideCount + ', minmax(0, 1fr))' }}>
            {pics.slice(0, sideCount).map((pic, i) => (
              <Pic key={pic} src={pic} lead={i === 0} video={isStill(item, pic)} className="h-full w-full" />
            ))}
          </span>
        ) : null}
        <span className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <span className="line-clamp-2 shrink-0 text-lg font-bold uppercase leading-6 tracking-tight text-textPrimary">{signPieces(item.subject)}</span>
          <span className="mt-1 flex min-h-0 flex-1 flex-col">
            <BodyText body={body} breaks={item.breaks} signs={signs} lineH={17} className="text-xs leading-[17px] text-textSecondary" />
          </span>
        </span>
      </span>
      <Counts item={item} className="border-t border-primaryStroke px-2 py-0.5" />
    </Link>
  )
})

const Ad = memo(function Ad({ item, place, w, h, phone }: { item: BulletinItem; place: Placement; w: number; h: number; phone: boolean }) {
  const pics = gallery(item)
  const body = bodyOf(item)
  const signs = useSigns(item.said)
  const wide = place.colSpan >= 2
  const tall = place.rowSpan >= 2
  const pad = 12
  const subjectLines = item.subject ? Math.min(2, Math.max(1, Math.ceil(item.subject.length / Math.max(8, (w - pad) / (wide ? 7 : 6.4))))) : 0
  const subjectH = subjectLines * 16
  const countsH = 16
  const avail = Math.max(0, h - pad - subjectH - countsH - 2)
  const lineH = phone ? 16 : 15
  const size = phone ? 12 : 11
  const ownRows = (width: number) => body.own.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(6, width / (size * 0.55)))), 0)
  const count = (width: number) => ownRows(width) + body.replies.length
  let mode: 'none' | 'side' | 'stack' | 'poster' | 'grid' = 'none'
  if (pics.length) {
    if (wide) {
      const sideText = count((w - pad) * 0.58)
      if (!tall && sideText <= 1 && pics.length >= 2) mode = 'grid'
      else if (sideText <= 1 && tall) mode = 'poster'
      else mode = 'side'
    } else if (tall) {
      mode = count(w - pad) * lineH + replyGap(body) < avail * 0.45 ? 'poster' : 'stack'
    } else {
      mode = count(w - pad) <= 1 ? 'poster' : 'side'
    }
  }
  const sideW = Math.round((w - pad) * (wide ? 0.36 : 0.42))
  const textW = mode === 'side' ? w - pad - sideW - 8 : w - pad
  const plainPosterH = Math.round(Math.max(36, avail - Math.min(count(textW), 2) * lineH - (count(textW) ? 6 : 0)))
  const replyPosterH = posterHeight({ avail, least: 36, ownRows: ownRows(textW), replies: body.replies.length, ownLine: lineH, line: lineH })
  const posterH = mode !== 'poster' ? 0 : body.replies.length ? replyPosterH : plainPosterH
  const stackH = Math.round(avail * 0.5)
  const textH = mode === 'poster' ? avail - posterH - 6 : mode === 'grid' ? 0 : mode === 'stack' ? avail - stackH - 6 : avail
  const gridCount = Math.max(2, Math.min(pics.length, Math.floor((w - pad) / 90)))
  const posterCount = posterH < (w - pad) * 0.55 ? (wide ? 3 : 2) : 1
  const lead = pics[0]
  const text = textH >= lineH && count(textW) ? <BodyText body={body} breaks={item.breaks} signs={signs} lineH={lineH} className={cn('text-textSecondary', phone ? 'text-xs leading-[16px]' : 'text-[11px] leading-[15px]')} /> : null
  return (
    <Link to={'/board/' + item.board + '/' + item.slug} className={cn(BOX, 'p-1.5')} data-size={place.size}>
      {item.subject ? <span className={cn('line-clamp-2 shrink-0 font-bold leading-4 text-textPrimary', wide && !phone ? 'text-[13px]' : 'text-xs')}>{signPieces(item.subject)}</span> : null}
      {mode === 'grid' ? (
        <Strip item={item} pics={pics} count={gridCount} className="mt-1 flex-1" />
      ) : (
        <span className={cn('mt-0.5 flex min-h-0 flex-1 gap-2 overflow-hidden', mode === 'side' ? 'flex-row' : 'flex-col')}>
          {mode === 'stack' ? <Strip item={item} pics={pics} count={Math.min(pics.length, 2)} className="w-full shrink-0" style={{ height: stackH }} /> : null}
          {text ? <span className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{text}</span> : mode === 'side' ? <span className="flex-1" /> : null}
          {mode === 'side' && lead ? (
            <span className="block h-full shrink-0" style={{ width: sideW }}>
              <Pic src={lead} lead video={isStill(item, lead)} className="h-full w-full" />
            </span>
          ) : null}
          {mode === 'poster' ? <Strip item={item} pics={pics} count={posterCount} className="w-full shrink-0" style={{ height: posterH }} /> : null}
        </span>
      )}
      <Counts item={item} className="mt-auto pt-0.5" />
    </Link>
  )
})

export function ClassifiedsBulletin() {
  const ref = useRef<HTMLDivElement>(null)
  const phone = useIsMobile()
  const { layout, outline, show, retry } = useBulletinLayout(ref)
  return (
    <section aria-labelledby="home-bulletin-title" data-title="bulletin" className="flex min-w-0 flex-col md:min-h-0 md:flex-1">
      <h2 className="sticky top-0 z-30 flex h-12 w-fit bubble:h-14 bubble:pt-2 shrink-0 items-center max-md:static">
        <span id="home-bulletin-title" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-sm')}>
          bulletin
        </span>
      </h2>
      <div ref={ref} className="min-h-0 min-w-0 md:flex-1 md:overflow-hidden">
        {layout ? (
          <BulletinGrid layout={layout} phone={phone} round={false}>
            {layout.placements.map((place) => {
              const item = layout.items[place.id]
              if (!item) return null
              const w = place.colSpan * (layout.cellW - 3) + (place.colSpan - 1) * GAP
              const h = place.rowSpan * layout.cellH + (place.rowSpan - 1) * GAP
              return (
                <div key={place.id} className="min-h-0 min-w-0" style={placeStyle(place)}>
                  {place.size === 'big' ? <Display item={item} place={place} w={w} h={h} /> : <Ad item={item} place={place} w={w} h={h} phone={phone} />}
                </div>
              )
            })}
          </BulletinGrid>
        ) : (
          <BulletinOutline outline={outline} phone={phone} round={false} show={show} onRetry={retry} />
        )}
      </div>
    </section>
  )
}
