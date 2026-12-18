import { RiLayoutMasonryLine } from '@remixicon/react'
import type { CSSProperties, ReactNode } from 'react'

import type { BulletinLayout, BulletinShow, Placement } from '@/app/home/bulletin-service'
import { Button } from '@/shared-components/Button'
import { cn } from '@/utils/cn'

const GAP = 6

export function placeStyle(place: Placement): CSSProperties {
  return { gridColumn: place.col + ' / span ' + place.colSpan, gridRow: place.row + ' / span ' + place.rowSpan }
}

export function BulletinGrid({ layout, phone, round, busy, children }: { layout: BulletinLayout; phone: boolean; round: boolean; busy?: boolean; children: ReactNode }) {
  const style: CSSProperties = {
    gridTemplateColumns: 'repeat(' + layout.cols + ', minmax(0, 1fr))',
    gridTemplateRows: phone ? 'repeat(' + layout.rows + ', ' + Math.round(layout.cellH) + 'px)' : 'repeat(' + layout.rows + ', minmax(0, 1fr))',
    gap: GAP,
    height: phone ? undefined : '100%'
  }
  return (
    <div aria-busy={busy || undefined} className={cn('relative grid min-w-0 border border-primaryStroke bg-background p-1.5', round && 'rounded-card')} style={style}>
      {layout.gaps.map((place) => (
        <Outline key={place.id} place={place} round={round} />
      ))}
      {children}
    </div>
  )
}

function Outline({ place, round }: { place: Placement; round: boolean }) {
  return <span aria-hidden className={cn('min-h-0 min-w-0 border border-primaryStroke bg-backgroundSecondary', round && 'rounded-card')} style={placeStyle(place)} />
}

export function BulletinOutline({ outline, phone, round, show, onRetry }: { outline: BulletinLayout | null; phone: boolean; round: boolean; show: BulletinShow; onRetry: () => void }) {
  if (!outline) return <span className="block h-full min-h-[320px] w-full" />
  return (
    <BulletinGrid layout={outline} phone={phone} round={round} busy={show === 'outline'}>
      {outline.placements.map((place) => (
        <Outline key={place.id} place={place} round={round} />
      ))}
      {show === 'failed' || show === 'empty' ? (
        <div id={'bulletin-box-' + show} className={cn('absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background text-center', round && 'rounded-card')}>
          <RiLayoutMasonryLine aria-hidden size={32} className="text-textTertiary" />
          <p className="text-textSecondary">{show === 'failed' ? 'boards did not load' : 'no threads yet'}</p>
          {show === 'failed' && (
            <Button id="bulletin-retry" size="sm" onClick={onRetry}>
              try again
            </Button>
          )}
        </div>
      ) : null}
    </BulletinGrid>
  )
}
