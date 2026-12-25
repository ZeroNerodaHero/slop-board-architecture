import { primaryOf, type StripItem } from '@/app/board/attach-order';
import { TILE_HELD, useReorder } from '@/shared-components/Reorderable';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export const STRIP_HOLD_MS = 300;

export function stripName(items: readonly (StripItem & { file: { name: string } })[], key: string): string {
  const item = items.find((one) => one.key === key);
  if (!item) return 'item';
  if (item.kind === 'image') return `image ${items.filter((one) => one.kind === 'image').indexOf(item) + 1}`;
  return item.kind === 'video' ? 'video' : item.file.name;
}

export function useStrip(items: readonly (StripItem & { file: { name: string } })[], onMove: (key: string, to: number) => void) {
  const reorder = useReorder({ keys: items.map((item) => item.key), name: (key) => stripName(items, key), onMove, axis: 'x', hold: STRIP_HOLD_MS, glide: true });
  return {
    ...reorder,
    primary: primaryOf(reorder.order.flatMap((key) => items.find((item) => item.key === key) ?? [])),
    name: (key: string) => stripName(items, key),
    movable: items.length > 1,
    tile: (key: string) => ({ ...reorder.item(key), ...reorder.grip(key) }),
    look: (key: string) => cn(items.length > 1 && 'cursor-grab select-none [-webkit-touch-callout:none]', reorder.held === key && TILE_HELD)
  };
}

export function PrimaryButton({ id, name, primary, held, onPrimary }: { id: string; name: string; primary: boolean; held: boolean; onPrimary: () => void }) {
  return (
    <Tooltip content={held ? null : primary ? 'primary' : 'make primary'}>
      <button
        id={id}
        type="button"
        aria-label={primary ? `${name}, primary` : `${name}, make primary`}
        onClick={primary ? undefined : onPrimary}
        className={cn(
          'absolute inset-0 rounded-[inherit] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue',
          primary && 'cursor-[inherit]'
        )}
      />
    </Tooltip>
  );
}

export const TILE_HANDLE = 'absolute bottom-[3px] left-[3px] bg-background/90 p-px after:absolute after:-inset-[4px] max-md:after:-inset-[8px]';
