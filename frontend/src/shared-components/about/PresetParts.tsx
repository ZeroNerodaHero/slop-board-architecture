import { RiArrowDownSLine } from '@remixicon/react';
import type { ReactNode } from 'react';

import { type PresetDoc, type PresetSlots, presetWord, thumbOf } from '@/infra/about-presets';
import { buttonClassName } from '@/shared-components/Button';
import { MenuButton, type MenuItem } from '@/shared-components/MenuButton';
import { cn } from '@/utils/cn';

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

export function presetItems(slots: PresetSlots, onSave: (i: number) => void): MenuItem[] {
  return slots.map((slot, i) => ({
    key: `preset-${i + 1}`,
    id: `about-save-preset-${i + 1}`,
    label: `save to ${presetWord(i)}`,
    onPick: () => onSave(i),
    trail: slot ? (
      <>
        <span className="text-xs text-textTertiary">replace</span>
        <PresetThumb doc={slot} className="h-5 w-8" />
      </>
    ) : (
      <span className="text-xs text-textTertiary">empty</span>
    )
  }));
}

export function SplitPublish({
  id,
  slots,
  onSave,
  height,
  children
}: {
  id: string;
  slots: PresetSlots;
  onSave: (i: number) => void;
  height: string;
  children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-stretch">
      {children}
      <MenuButton
        id={id}
        menuId={`${id}-menu`}
        label="save to preset"
        items={presetItems(slots, onSave)}
        className={splitSide(buttonClassName('primary', cn('border-l-background/40 px-1.5 py-0 hover:border-l-background/40', height), 'sm'), 'r')}
      >
        <RiArrowDownSLine size={14} aria-hidden />
      </MenuButton>
    </div>
  );
}
