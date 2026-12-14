import { RiArrowDownSLine } from '@remixicon/react';
import type { ReactNode } from 'react';

import { type PresetDoc, type PresetSlots, thumbOf } from '@/infra/about-presets';
import { buttonClassName } from '@/shared-components/Button';
import { cn } from '@/utils/cn';

import { PresetSlotMenu } from './PresetSlotMenu';

const INSET = 0.12;

export function splitSide(className: string, side: 'l' | 'r'): string {
  return className.replace('rounded-control', side === 'l' ? 'rounded-l-control' : 'rounded-r-control');
}

export function PresetThumb({ doc, className }: { doc: PresetDoc; className?: string }) {
  const { cols, rows, rects } = thumbOf(doc);
  const fill = 'fill-textTertiary/45';
  return (
    <svg aria-hidden viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="xMidYMid meet" className={className}>
      {rects.map((r, i) => {
        const x = r.col - 1 + INSET;
        const y = r.row - 1 + INSET;
        const w = Math.max(0.1, r.w - 2 * INSET);
        const h = Math.max(0.1, r.h - 2 * INSET);
        const soft = Math.min(w, h) * 0.18;
        const round = Math.min(w, h) / 2;
        return (
          <g key={i}>
            <rect x={x} y={y} width={w} height={h} className={cn(fill, 'soft:hidden bubble:hidden')} />
            <rect x={x} y={y} width={w} height={h} rx={soft} className={cn(fill, 'hidden soft:inline')} />
            <rect x={x} y={y} width={w} height={h} rx={round} className={cn(fill, 'hidden bubble:inline')} />
          </g>
        );
      })}
    </svg>
  );
}

export function SplitPublish({
  id,
  slots,
  onSave,
  compact = false,
  children
}: {
  id: string;
  slots: PresetSlots;
  onSave: (i: number) => void;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-stretch">
      {children}
      <PresetSlotMenu
        id={id}
        slots={slots}
        onSave={onSave}
        className={splitSide(
          buttonClassName(
            'primary',
            cn('relative -ml-px h-auto min-h-0 w-7 px-0 py-0 border-l-black/20 hover:border-l-black/20 max-md:min-h-0 bubble:w-8', compact && 'w-9 bubble:w-10'),
            'sm'
          ),
          'r'
        )}
      >
        <RiArrowDownSLine size={14} aria-hidden />
      </PresetSlotMenu>
    </div>
  );
}
