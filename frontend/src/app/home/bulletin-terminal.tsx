import { RiChat3Line, RiEyeLine } from '@remixicon/react'
import { memo, useRef } from 'react'
import { Link } from 'react-router-dom'

import { greenLine } from '@/app/board/catalog'
import { LeadThumb } from '@/app/board/lead-thumb'
import { BulletinGrid, BulletinOutline, placeStyle } from '@/app/home/bulletin-frame'
import { ReplyText } from '@/app/home/bulletin-replies'
import { bodyOf, type BulletinItem, gallery, isStill, type Placement, posterHeight, replyGap } from '@/app/home/bulletin-service'
import { useBulletinLayout } from '@/app/home/bulletin-window'
import { useIsMobile } from '@/infra/mobile'
import type { Signs } from '@/shared-components/about/sign-font'
import { markedPieces, signPieces } from '@/shared-components/direction-marks'
import { OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const GAP = 6
const LINE = 17
const BIG_LINE = 21

const TILE =
  'flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary font-code outline-none hover:border-secondaryStroke focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function Words({ lines, breaks, signs }: { lines: string[]; breaks?: string; signs?: Signs }) {
  return lines.map((line, i) => (
    <span key={i} className={cn('block', greenLine(line) && 'text-increase', breaks)} style={{ minHeight: LINE }}>
      {line.split(/(>>\d+)/g).map((part, j) =>
        /^>>\d+$/.test(part) ? (
          <span key={j} className="text-primaryBlue">
            {part}
          </span>
        ) : (
          <span key={j}>{markedPieces(part, signs) || '\u00a0'}</span>
        )
      )}
    </span>
  ))
}

function Lines({ lines, clamp, signs, className }: { lines: string[]; clamp: number; signs?: Signs; className?: string }) {
  if (clamp <= 0 || lines.length === 0) return null
  return (
    <span className={cn('block min-w-0 overflow-hidden whitespace-pre-wrap break-words', className)} style={{ maxHeight: clamp * LINE }}>
      <Words lines={lines} signs={signs} />
    </span>
  )
}

function Head({ item }: { item: BulletinItem }) {
  return (
    <span className="flex min-w-0 shrink-0 items-baseline gap-x-2 overflow-hidden whitespace-nowrap text-[11px] leading-4 text-textTertiary">
      <span className="text-textSecondary">{'0x' + item.opNum.toString(16).padStart(8, '0')}</span>
      <span style={{ color: item.color }}>/{item.board}/</span>
      <Tooltip content={counted(item.replies, 'reply', 'replies')}>
        <span role="img" aria-label={counted(item.replies, 'reply', 'replies')} className="ml-auto inline-flex items-center gap-1 self-center tabular-nums">
          <RiChat3Line aria-hidden size={11} />
          {compactCount(item.replies)}
        </span>
      </Tooltip>
      <Tooltip content={counted(item.views, 'view', 'views')}>
        <span role="img" aria-label={counted(item.views, 'view', 'views')} className="inline-flex items-center gap-1 self-center tabular-nums">
          <RiEyeLine aria-hidden size={11} />
          {compactCount(item.views)}
        </span>
      </Tooltip>
    </span>
  )
}

function Frame({ pic, lead = false, video = false }: { pic: string; lead?: boolean; video?: boolean }) {
  const phone = useIsMobile()
  return (
    <span className="relative block h-full w-full overflow-hidden rounded-card border border-primaryStroke">
      <LeadThumb src={pic} video={video} eager={lead || !phone} home />
    </span>
  )
}

const Tile = memo(function Tile({ item, place, cellW, cellH }: { item: BulletinItem; place: Placement; cellW: number; cellH: number }) {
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
  const ownRows = (width: number) => body.own.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPer(width))), 0)
  const count = (width: number) => ownRows(width) + body.replies.length
  let mode: 'none' | 'side' | 'stack' | 'poster' | 'grid' = 'none'
  if (pics.length) {
    if (wide) {
      const sideText = count(innerW * 0.58)
      if (!tall && sideText <= 1 && pics.length >= 2) mode = 'grid'
      else if (sideText <= 1 && tall) mode = 'poster'
      else mode = 'side'
    } else if (tall) {
      mode = count(innerW) * LINE + replyGap(body) < avail * 0.45 ? 'poster' : 'stack'
    } else {
      mode = count(innerW) <= 1 ? 'poster' : 'side'
    }
  }
  const sideW = Math.round(innerW * (wide ? (big ? 0.4 : 0.38) : 0.42))
  let posterH = 0
  if (mode === 'poster') posterH = Math.round(Math.max(40, avail - Math.min(count(innerW), 2) * LINE - (count(innerW) ? 6 : 0)))
  if (mode === 'poster' && body.replies.length) posterH = posterHeight({ avail, least: 40, ownRows: ownRows(innerW), replies: body.replies.length, ownLine: big ? BIG_LINE : LINE, line: LINE })
  if (mode === 'poster' && posterH > avail) posterH = avail
  const textH = mode === 'poster' ? avail - posterH - 6 : mode === 'grid' ? 0 : avail
  const clamp = Math.max(0, Math.floor(textH / LINE))
  const gridPics = pics.slice(0, Math.max(2, Math.min(pics.length, Math.floor(innerW / 90))))
  const lead = pics[0]
  const textClass = cn('text-textSecondary', big ? 'text-[12.5px]' : 'text-xs')
  return (
    <Link to={'/board/' + item.board + '/' + item.slug} className={cn(TILE, 'gap-1 px-2 py-2')} data-size={place.size}>
      <Head item={item} />
      {item.subject ? (
        <span className={cn('min-w-0 shrink-0 break-words font-semibold text-textPrimary', big ? 'line-clamp-2 text-[15px] leading-[22px]' : 'line-clamp-2 text-[13px] leading-[18px]')}>
          {signPieces(item.subject)}
        </span>
      ) : null}
      {mode === 'grid' ? (
        <span className="grid min-h-0 flex-1 gap-1.5 overflow-hidden" style={{ gridTemplateColumns: 'repeat(' + gridPics.length + ', minmax(0, 1fr))' }}>
          {gridPics.map((pic, i) => (
            <Frame key={pic} pic={pic} lead={i === 0} video={isStill(item, pic)} />
          ))}
        </span>
      ) : (
        <span className={cn('flex min-h-0 flex-1 gap-2 overflow-hidden', mode === 'side' ? 'flex-row' : 'flex-col', body.replies.length > 0 && '-mx-1 px-1')}>
          {mode === 'stack' && lead ? (
            <span className="block w-full shrink-0 overflow-hidden" style={{ height: Math.round(avail * 0.5) }}>
              <Frame pic={lead} lead video={isStill(item, lead)} />
            </span>
          ) : null}
          {clamp > 0 && body.replies.length ? (
            <ReplyText own={body.own.length ? <Words lines={body.own} signs={item.signs} breaks={item.breaks} /> : null} replies={body.replies} line={LINE} round className={cn('whitespace-pre-wrap', textClass)} />
          ) : clamp > 0 && body.own.length ? (
            <span className={cn('min-h-0 min-w-0 overflow-hidden', mode === 'side' ? 'flex-1' : 'shrink-0')}>
              <Lines
                lines={body.own}
                clamp={mode === 'stack' ? Math.max(0, Math.floor((avail - Math.round(avail * 0.5) - 6) / LINE)) : clamp}
                signs={item.signs}
                className={cn(textClass, item.breaks)}
              />
            </span>
          ) : mode === 'side' ? (
            <span className="flex-1" />
          ) : null}
          {mode === 'side' && lead ? (
            <span className="block h-full shrink-0" style={{ width: sideW }}>
              <Frame pic={lead} lead video={isStill(item, lead)} />
            </span>
          ) : null}
          {mode === 'poster' ? (
            <span className="block w-full shrink-0 overflow-hidden" style={{ height: posterH }}>
              {pics.length >= 2 && posterH < innerW * 0.55 ? (
                <span className="grid h-full gap-1.5" style={{ gridTemplateColumns: 'repeat(' + Math.min(pics.length, wide ? 3 : 2) + ', minmax(0, 1fr))' }}>
                  {pics.slice(0, wide ? 3 : 2).map((pic, i) => (
                    <Frame key={pic} pic={pic} lead={i === 0} video={isStill(item, pic)} />
                  ))}
                </span>
              ) : lead ? (
                <Frame pic={lead} lead video={isStill(item, lead)} />
              ) : null}
            </span>
          ) : null}
        </span>
      )}
    </Link>
  )
})

export function TerminalBulletin() {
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
          <BulletinGrid layout={layout} phone={phone} round>
            {layout.placements.map((place) => {
              const item = layout.items[place.id]
              if (!item) return null
              return (
                <div key={place.id} className="min-h-0 min-w-0" style={placeStyle(place)}>
                  <Tile item={item} place={place} cellW={layout.cellW - 3} cellH={layout.cellH} />
                </div>
              )
            })}
          </BulletinGrid>
        ) : (
          <BulletinOutline outline={outline} phone={phone} round show={show} onRetry={retry} />
        )}
      </div>
    </section>
  )
}
