import { RiStarFill, RiStarLine } from '@remixicon/react';

import { primaryOf, type StripItem } from '@/app/board/attach-order';
import { useReorder } from '@/shared-components/Reorderable';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export const STRIP_HOLD_MS = 300;

const CORNER =
  'absolute flex h-[18px] w-[18px] items-center justify-center rounded-control border bg-background/90 after:absolute after:-inset-[5px] focus-visible:border-primaryBlue focus-visible:outline-none max-md:after:-inset-[8px]';

export function stripName(items: readonly (StripItem & { file: { name: string } })[], key: string): string {
  const item = items.find((one) => one.key === key);
  if (!item) return 'item';
  if (item.kind === 'image') return `image ${items.filter((one) => one.kind === 'image').indexOf(item) + 1}`;
  return item.kind === 'video' ? 'video' : item.file.name;
}

export function useStrip(items: readonly (StripItem & { file: { name: string } })[], onMove: (key: string, to: number) => void) {
  const reorder = useReorder({ keys: items.map((item) => item.key), name: (key) => stripName(items, key), onMove, axis: 'x', hold: STRIP_HOLD_MS });
  const primary = primaryOf(items);
  return { ...reorder, primary, movable: (key: string) => items.length > 1 && key !== primary };
}

export function StarButton({ id, primary, onStar }: { id: string; primary: boolean; onStar: () => void }) {
  const words = primary ? 'primary image' : 'make primary';
  return (
    <Tooltip content={words}>
      <button
        id={id}
        type="button"
        data-star=""
        aria-label={words}
        aria-pressed={primary}
        onClick={primary ? undefined : onStar}
        className={cn(
          CORNER,
          'left-[3px] top-[3px]',
          primary ? 'border-primaryBlue text-primaryBlue' : 'border-secondaryStroke text-textPrimary hover:border-primaryBlue hover:text-primaryBlue'
        )}
      >
        {primary ? <RiStarFill aria-hidden size={11} /> : <RiStarLine aria-hidden size={11} />}
      </button>
    </Tooltip>
  );
}

export const TILE_HANDLE = 'absolute bottom-[3px] left-[3px] bg-background/90 p-px after:absolute after:-inset-[4px] max-md:after:-inset-[8px]';
