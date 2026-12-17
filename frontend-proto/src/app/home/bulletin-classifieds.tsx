import { useRef, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'

import type { BulletinItem, Placement } from '@/app/home/bulletin-client'
import { useBulletinLayout } from '@/app/home/bulletin-window'
import { BOARDS } from '@/contracts/model'
import { useIsMobile } from '@/infra/mobile'
import { OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { compactCount } from '@/utils/count'

const GAP = 6

const BOX =
  'flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-none border border-primaryStroke bg-backgroundSecondary outline-none hover:border-secondaryStroke focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function tone(board: string): string | undefined {
  const found = BOARDS.find((item) => item.slug === board)
  return found ? 'rgb(' + found.accent.join(' ') + ')' : undefined
}

function greenLine(line: string): boolean {
  return line.startsWith('>') && !/^>>\d/.test(line)
}

function Lines({ lines, clamp, lineH, className }: { lines: string[]; clamp: number; lineH: number; className?: string }) {
  if (clamp <= 0 || lines.length === 0) return null
  return (
    <span className={cn('block min-w-0 overflow-hidden break-words', className)} style={{ maxHeight: clamp * lineH }}>
      {lines.map((line, i) => (
        <span key={i} className={cn('block', greenLine(line) && 'text-increase')} style={{ minHeight: lineH }}>
          {line || '\u00a0'}
        </span>
      ))}
    </span>
  )
}

function Pic({ src, w, h, className, style }: { src: string; w: number; h: number; className?: string; style?: CSSProperties }) {
  return (
    <span className={cn('block shrink-0 overflow-hidden border border-primaryStroke bg-backgroundTertiary', className)} style={style}>
      <img src={src} alt="" width={w} height={h} className="h-full w-full object-cover" />
    </span>
  )
}

function Counts({ item, className }: { item: BulletinItem; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-baseline gap-2 overflow-hidden whitespace-nowrap font-code text-[10px] leading-4 text-textTertiary', className)}>
      <span style={{ color: tone(item.board) }}>/{item.board}/</span>
      <Tooltip content={item.replies + ' replies'}>
        <span>
          <span className="text-textSecondary">{compactCount(item.replies)}</span> r
        </span>
      </Tooltip>
      <Tooltip content={item.views + ' views'}>
        <span>
          <span className="text-textSecondary">{compactCount(item.views)}</span> v
        </span>
      </Tooltip>
    </span>
  )
}

type PicSrc = { src: string; w: number; h: number }

const FILLER_TEXT = new Set(['same here', 'same read', 'worth a look', 'still here', 'clip'])

function gallery(item: BulletinItem): PicSrc[] {
  const out: PicSrc[] = []
  const seen = new Set<string>()
  for (const pic of [item.image ?? item.thumb, ...item.tail.map((reply) => reply.image)]) {
    if (!pic || seen.has(pic.src)) continue
    seen.add(pic.src)
    out.push(pic)
  }
  return out
}

function clean(line: string): string {
  return line.replace(/https?:\/\/\S+/g, '').replace(/[ \t]+/g, ' ').trim()
}

function bodyOf(item: BulletinItem): string[] {
  const own = item.lines.map(clean).filter(Boolean)
  const replies = item.tail
    .map((reply) => clean(reply.text.replace(/^(>>\d+\s*)+/, '')))
    .filter((text) => text && !FILLER_TEXT.has(text.toLowerCase()))
    .map((text) => '>> ' + text)
  return own.length >= 3 ? own : [...own, ...replies]
}

function Strip({ pics, count, className, style }: { pics: PicSrc[]; count: number; className?: string; style?: CSSProperties }) {
  const shown = pics.slice(0, Math.max(1, count))
  return (
    <span className={cn('grid min-h-0 min-w-0 gap-1.5 overflow-hidden', className)} style={{ ...style, gridTemplateColumns: 'repeat(' + shown.length + ', minmax(0, 1fr))' }}>
      {shown.map((pic) => (
        <Pic key={pic.src} src={pic.src} w={pic.w} h={pic.h} className="h-full w-full" />
      ))}
    </span>
  )
}

function Display({ item, place, w, h }: { item: BulletinItem; place: Placement; w: number; h: number }) {
  const pics = gallery(item)
  const body = bodyOf(item)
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
        <span style={{ color: tone(item.board) }}>/{item.board}/</span>
        <span>{'no. ' + item.no}</span>
      </span>
      <span className={cn('flex min-h-0 flex-1 gap-3 overflow-hidden p-2', tall ? 'flex-col' : 'flex-row')}>
        {pics.length && tall ? <Strip pics={pics} count={topCount} className="w-full shrink-0" style={{ height: topH }} /> : null}
        {pics.length && !tall ? (
          <span className="grid h-full w-[40%] shrink-0 gap-1.5 overflow-hidden" style={{ gridTemplateRows: 'repeat(' + sideCount + ', minmax(0, 1fr))' }}>
            {pics.slice(0, sideCount).map((pic) => (
              <Pic key={pic.src} src={pic.src} w={pic.w} h={pic.h} className="h-full w-full" />
            ))}
          </span>
        ) : null}
        <span className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <span className="line-clamp-2 shrink-0 text-lg font-bold uppercase leading-6 tracking-tight text-textPrimary">{item.subject}</span>
          <Lines lines={body} clamp={Math.max(1, Math.floor((tall ? textH - topH - 8 : textH) / 17))} lineH={17} className="mt-1 text-xs leading-[17px] text-textSecondary" />
        </span>
      </span>
      <Counts item={item} className="border-t border-primaryStroke px-2 py-0.5" />
    </Link>
  )
}

function Ad({ item, place, w, h, phone }: { item: BulletinItem; place: Placement; w: number; h: number; phone: boolean }) {
  const pics = gallery(item)
  const body = bodyOf(item)
  const wide = place.colSpan >= 2
  const tall = place.rowSpan >= 2
  const pad = 12
  const subjectLines = item.subject ? Math.min(2, Math.max(1, Math.ceil(item.subject.length / Math.max(8, (w - pad) / (wide ? 7 : 6.4))))) : 0
  const subjectH = subjectLines * 16
  const countsH = 16
  const avail = Math.max(0, h - pad - subjectH - countsH - 2)
  const lineH = phone ? 16 : 15
  const size = phone ? 12 : 11
  const count = (width: number) => body.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(6, width / (size * 0.55)))), 0)
  let mode: 'none' | 'side' | 'stack' | 'poster' | 'grid' = 'none'
  if (pics.length) {
    if (wide) {
      const sideText = count((w - pad) * 0.58)
      if (!tall && sideText <= 1 && pics.length >= 2) mode = 'grid'
      else if (sideText <= 1 && tall) mode = 'poster'
      else mode = 'side'
    } else if (tall) {
      mode = count(w - pad) * lineH < avail * 0.45 ? 'poster' : 'stack'
    } else {
      mode = count(w - pad) <= 1 ? 'poster' : 'side'
    }
  }
  const sideW = Math.round((w - pad) * (wide ? 0.36 : 0.42))
  const textW = mode === 'side' ? w - pad - sideW - 8 : w - pad
  const posterH = mode === 'poster' ? Math.round(Math.max(36, avail - Math.min(count(textW), 2) * lineH - (count(textW) ? 6 : 0))) : 0
  const stackH = Math.round(avail * 0.5)
  const textH = mode === 'poster' ? avail - posterH - 6 : mode === 'grid' ? 0 : mode === 'stack' ? avail - stackH - 6 : avail
  const clamp = Math.max(0, Math.floor(textH / lineH))
  const gridCount = Math.max(2, Math.min(pics.length, Math.floor((w - pad) / 90)))
  const posterCount = posterH < (w - pad) * 0.55 ? (wide ? 3 : 2) : 1
  const lead = pics[0]
  const text = clamp > 0 && body.length ? <Lines lines={body} clamp={clamp} lineH={lineH} className={cn('text-textSecondary', phone ? 'text-xs' : 'text-[11px]')} /> : null
  return (
    <Link to={'/board/' + item.board + '/' + item.slug} className={cn(BOX, 'p-1.5')} data-size={place.size}>
      {item.subject ? <span className={cn('line-clamp-2 shrink-0 font-bold leading-4 text-textPrimary', wide && !phone ? 'text-[13px]' : 'text-xs')}>{item.subject}</span> : null}
      {mode === 'grid' ? (
        <Strip pics={pics} count={gridCount} className="mt-1 flex-1" />
      ) : (
        <span className={cn('mt-0.5 flex min-h-0 flex-1 gap-2 overflow-hidden', mode === 'side' ? 'flex-row' : 'flex-col')}>
          {mode === 'stack' ? <Strip pics={pics} count={Math.min(pics.length, 2)} className="w-full shrink-0" style={{ height: stackH }} /> : null}
          {text ? <span className={cn('min-h-0 min-w-0 overflow-hidden', mode === 'side' ? 'flex-1' : 'shrink-0')}>{text}</span> : mode === 'side' ? <span className="flex-1" /> : null}
          {mode === 'side' && lead ? (
            <span className="block h-full shrink-0" style={{ width: sideW }}>
              <Pic src={lead.src} w={lead.w} h={lead.h} className="h-full w-full" />
            </span>
          ) : null}
          {mode === 'poster' ? <Strip pics={pics} count={posterCount} className="w-full shrink-0" style={{ height: posterH }} /> : null}
        </span>
      )}
      <Counts item={item} className="mt-auto pt-0.5" />
    </Link>
  )
}

export function ClassifiedsBulletin() {
  const ref = useRef<HTMLDivElement>(null)
  const phone = useIsMobile()
  const { layout } = useBulletinLayout(ref)
  const style: CSSProperties | undefined = layout
    ? {
        gridTemplateColumns: 'repeat(' + layout.cols + ', minmax(0, 1fr))',
        gridTemplateRows: phone ? undefined : 'repeat(' + layout.rows + ', minmax(0, 1fr))',
        gridAutoRows: phone ? Math.round(layout.cellH) : undefined,
        gap: GAP,
        height: phone ? undefined : '100%'
      }
    : undefined
  return (
    <section aria-labelledby="home-bulletin-title" className="flex min-w-0 flex-col md:min-h-0 md:flex-1">
      <h2 className="sticky top-[var(--banner-h,0px)] z-30 flex h-16 w-fit shrink-0 items-center max-md:static">
        <span id="home-bulletin-title" className={cn(SECTION_TITLE, OFFLINE_LINE, 'text-sm')}>
          bulletin
        </span>
      </h2>
      <div ref={ref} className="min-h-0 min-w-0 md:flex-1 md:overflow-hidden">
        {layout ? (
          <div className="grid min-w-0 border border-primaryStroke bg-background p-1.5" style={style}>
            {layout.placements.map((place) => {
              const item = layout.items[place.id]
              if (!item) return null
              const w = place.colSpan * (layout.cellW - 3) + (place.colSpan - 1) * GAP
              const h = place.rowSpan * layout.cellH + (place.rowSpan - 1) * GAP
              return (
                <div key={place.id} className="min-h-0 min-w-0" style={{ gridColumn: place.col + ' / span ' + place.colSpan, gridRow: place.row + ' / span ' + place.rowSpan }}>
                  {place.size === 'big' ? <Display item={item} place={place} w={w} h={h} /> : <Ad item={item} place={place} w={w} h={h} phone={phone} />}
                </div>
              )
            })}
          </div>
        ) : (
          <span className="block h-full min-h-[320px] w-full rounded-card bg-backgroundTertiary" />
        )}
      </div>
    </section>
  )
}
