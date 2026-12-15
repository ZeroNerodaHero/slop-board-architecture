import { RiDeleteBinLine, RiFileCopyLine } from '@remixicon/react';

import { type AboutBlock, type ActsSide, actsSide, RETIRED_KINDS } from '@/infra/about-blocks';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

import { cellStyle } from './AboutGrid';

const ACT =
  'flex size-7 items-center justify-center rounded-control transition-[color,transform] duration-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:active:scale-100';

const ACT_PX = 28;

const SIDE_AT: Record<ActsSide, string> = {
  in: 'right-3 top-3',
  above: 'right-0 bottom-[calc(100%+8px)]',
  below: 'right-0 top-[calc(100%+8px)]',
  right: 'top-0 left-[calc(100%+8px)]',
  left: 'top-0 right-[calc(100%+8px)]'
};

export function BlockActions({
  b,
  blocks,
  cols,
  rows,
  cell,
  onDuplicate,
  onRemove
}: {
  b: AboutBlock;
  blocks: readonly AboutBlock[];
  cols: number;
  rows: number;
  cell: number;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const side = actsSide(blocks, b, cols, rows, cell, { w: ACT_PX * (RETIRED_KINDS.has(b.kind) ? 1 : 2) + 2, h: ACT_PX + 2 });
  const tip = side === 'below' ? 'bottom' : 'top';
  return (
    <div style={cellStyle(b)} className="pointer-events-none relative min-w-0">
      <div
        id="about-cell-actions"
        role="toolbar"
        aria-label="block"
        data-side={side}
        className={cn('pointer-events-auto absolute flex rounded-control border border-primaryBlue bg-backgroundSecondary', SIDE_AT[side])}
      >
        {!RETIRED_KINDS.has(b.kind) && (
          <Tooltip content="duplicate" at={tip}>
            <button
              id="about-cell-duplicate"
              type="button"
              aria-label="duplicate"
              onClick={onDuplicate}
              className={cn(ACT, 'text-textSecondary hover:text-textPrimary')}
            >
              <RiFileCopyLine size={16} aria-hidden />
            </button>
          </Tooltip>
        )}
        <Tooltip content="delete" at={tip}>
          <button id="about-delete" type="button" aria-label="delete" onClick={onRemove} className={cn(ACT, 'text-decrease')}>
            <RiDeleteBinLine size={16} aria-hidden />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
