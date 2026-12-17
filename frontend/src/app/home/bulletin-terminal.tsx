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
const LINE = 17

const TILE =
  'flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary font-code outline-none hover:border-secondaryStroke focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function tone(board: string): string | undefined {
  const found = BOARDS.find((item) => item.slug === board)
  return found ? 'rgb(' + found.accent.join(' ') + ')' : undefined
}

function greenLine(line: string): boolean {
  return line.startsWith('>') && !/^>>\d/.test(line)
}

function Lines({ lines, clamp, className }: { lines: string[]; clamp: number; className?: string }) {
  if (clamp <= 0 || lines.length === 0) return null
  return (
    <span className={cn('block min-w-0 overflow-hidden whitespace-pre-wrap break-words', className)} style={{ maxHeight: clamp * LINE }}>
      {lines.map((line, i) => (
        <span key={i} className={cn('block', greenLine(line) && 'text-increase')} style={{ minHeight: LINE }}>
          {line.split(/(>>\d+)/g).map((part, j) =>
            /^>>\d+$/.test(part) ? (
              <span key={j} className="text-primaryBlue">
                {part}
              </span>
            ) : (
              <span key={j}>{part || '\u00a0'}</span>
            )
          )}
        </span>
      ))}
    </span>
  )
}

function Head({ item, compact }: { item: BulletinItem; compact: boolean }) {
  return (
    <span className="flex min-w-0 shrink-0 items-baseline gap-x-2 overflow-hidden whitespace-nowrap text-[11px] leading-4 text-textTertiary">
      {!compact && <span className="text-textSecondary">{'0x' + item.no.toString(16).padStart(8, '0')}</span>}
      <span style={{ color: tone(item.board) }}>/{item.board}/</span>
      <Tooltip content={item.replies + ' replies'}>
        <span className="ml-auto tabular-nums">{compactCount(item.replies)} r</span>
      </Tooltip>
      <Tooltip content={item.views + ' views'}>
        <span className="tabular-nums">{compactCount(item.views)} v</span>
      </Tooltip>
    </span>
  )
}

type Pic = { src: string; w: number; h: number }

function gallery(item: BulletinItem): Pic[] {
  const out: Pic[] = []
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

const FILLER_TEXT = new Set(['same here', 'same read', 'worth a look', 'still here', 'clip'])

function bodyOf(item: BulletinItem): string[] {
  const own = item.lines.map(clean).filter(Boolean)
  const replies = item.tail
    .map((reply) => clean(reply.text.replace(/^(>>\d+\s*)+/, '')))
    .filter((text) => text && !FILLER_TEXT.has(text.toLowerCase()))
    .map((text) => '>> ' + text)
  return own.length >= 3 ? own : [...own, ...replies]
}

function Frame({ pic }: { pic: Pic }) {
  return (
    <span className="block h-full w-full overflow-hidden rounded-card border border-primaryStroke">
      <img src={pic.src} alt="" width={pic.w} height={pic.h} className="h-full w-full object-cover" />
    </span>
  )
}

function Tile({ item, place, cellW, cellH, phone }: { item: BulletinItem; place: Placement; cellW: number; cellH: number; phone: boolean }) {
  const w = place.colSpan * cellW + (place.colSpan - 1) * GAP
  const h = place.rowSpan * cellH + (place.rowSpan - 1) * GAP
  const big = place.colSpan * place.rowSpan >= 4
  const wide = place.colSpan >= 2
  const tall = place.rowSpan >= 2
  const pics = gallery(item)
  const innerW = w - 18
  const innerH = h - 18
  const headH = 16
  const subjectSize = big ? 15 : 13
  const subjectLine = big ? 22 : 18
  const charsPer = (width: number, size = 12) => Math.max(6, Math.floor(width / (size * 0.6)))
  const subjectLines = item.subject ? Math.min(2, Math.max(1, Math.ceil(item.subject.length / charsPer(innerW, subjectSize)))) : 0
  const subjectH = subjectLines * subjectLine + (subjectLines ? 4 : 0)
  const body = bodyOf(item)
  const avail = Math.max(0, innerH - headH - subjectH)
  const count = (width: number) => body.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPer(width))), 0)
  let mode: 'none' | 'side' | 'stack' | 'poster' | 'grid' = 'none'
  if (pics.length) {
    if (wide) {
      const sideText = count(innerW * 0.58)
      if (!tall && sideText <= 1 && pics.length >= 2) mode = 'grid'
      else if (sideText <= 1 && tall) mode = 'poster'
      else mode = 'side'
    } else if (tall) {
      mode = count(innerW) * LINE < avail * 0.45 ? 'poster' : 'stack'
    } else {
      mode = count(innerW) <= 1 ? 'poster' : 'side'
    }
  }
  const sideW = Math.round(innerW * (wide ? (big ? 0.4 : 0.38) : 0.42))
  let posterH = 0
  if (mode === 'poster') posterH = Math.round(Math.max(40, avail - Math.min(count(innerW), 2) * LINE - (count(innerW) ? 6 : 0)))
  if (mode === 'poster' && posterH > avail) posterH = avail
  const textH = mode === 'poster' ? avail - posterH - 6 : mode === 'grid' ? 0 : avail
  const clamp = Math.max(0, Math.floor(textH / LINE))
  const gridPics = pics.slice(0, Math.max(2, Math.min(pics.length, Math.floor(innerW / 90))))
  const lead = pics[0]
  return (
    <Link to={'/board/' + item.board + '/' + item.slug} className={cn(TILE, 'gap-1 px-2 py-2')} data-size={place.size}>
      <Head item={item} compact={!wide || phone} />
      {item.subject ? (
        <span className={cn('min-w-0 shrink-0 break-words font-semibold text-textPrimary', big ? 'line-clamp-2 text-[15px] leading-[22px]' : 'line-clamp-2 text-[13px] leading-[18px]')}>
          {item.subject}
        </span>
      ) : null}
      {mode === 'grid' ? (
        <span className="grid min-h-0 flex-1 gap-1.5 overflow-hidden" style={{ gridTemplateColumns: 'repeat(' + gridPics.length + ', minmax(0, 1fr))' }}>
          {gridPics.map((pic) => (
            <Frame key={pic.src} pic={pic} />
          ))}
        </span>
      ) : (
        <span className={cn('flex min-h-0 flex-1 gap-2 overflow-hidden', mode === 'side' ? 'flex-row' : 'flex-col')}>
          {mode === 'stack' && lead ? (
            <span className="block w-full shrink-0 overflow-hidden" style={{ height: Math.round(avail * 0.5) }}>
              <Frame pic={lead} />
            </span>
          ) : null}
          {clamp > 0 && body.length ? (
            <span className={cn('min-h-0 min-w-0 overflow-hidden', mode === 'side' ? 'flex-1' : 'shrink-0')}>
              <Lines
                lines={body}
                clamp={mode === 'stack' ? Math.max(0, Math.floor((avail - Math.round(avail * 0.5) - 6) / LINE)) : clamp}
                className={cn('text-textSecondary', big ? 'text-[12.5px]' : 'text-xs')}
              />
            </span>
          ) : mode === 'side' ? (
            <span className="flex-1" />
          ) : null}
          {mode === 'side' && lead ? (
            <span className="block h-full shrink-0" style={{ width: sideW }}>
              <Frame pic={lead} />
            </span>
          ) : null}
          {mode === 'poster' ? (
            <span className="block w-full shrink-0 overflow-hidden" style={{ height: posterH }}>
              {pics.length >= 2 && posterH < innerW * 0.55 ? (
                <span className="grid h-full gap-1.5" style={{ gridTemplateColumns: 'repeat(' + Math.min(pics.length, wide ? 3 : 2) + ', minmax(0, 1fr))' }}>
                  {pics.slice(0, wide ? 3 : 2).map((pic) => (
                    <Frame key={pic.src} pic={pic} />
                  ))}
                </span>
              ) : lead ? (
                <Frame pic={lead} />
              ) : null}
            </span>
          ) : null}
        </span>
      )}
    </Link>
  )
}

export function TerminalBulletin() {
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
          <div className="grid min-w-0 rounded-card border border-primaryStroke bg-background p-1.5" style={style}>
            {layout.placements.map((place) => {
              const item = layout.items[place.id]
              if (!item) return null
              return (
                <div key={place.id} className="min-h-0 min-w-0" style={{ gridColumn: place.col + ' / span ' + place.colSpan, gridRow: place.row + ' / span ' + place.rowSpan }}>
                  <Tile item={item} place={place} cellW={layout.cellW - 3} cellH={layout.cellH} phone={phone} />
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
