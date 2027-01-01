import { cn } from '@/utils/cn';

const FACE = new URL('./removed-face.webp', import.meta.url).href;

export function RemovedTile({ word = 'removed', edge = false, red = false, className }: { word?: string; edge?: boolean; red?: boolean; className?: string }) {
  return (
    <span
      role="img"
      aria-label={word}
      data-removed-tile=""
      className={cn('block h-full w-full overflow-hidden bg-backgroundSecondary [container-type:size]', edge && 'rounded-[inherit] border border-primaryStroke', className)}
    >
      <span className="flex h-full w-full flex-col items-center justify-center gap-1.5">
        <img src={FACE} alt="" draggable={false} className="h-[65cqmin] w-[65cqmin] object-contain opacity-45 [@container(min-width:90px)_and_(min-height:90px)]:h-[min(48cqmin,9rem)]" />
        <span
          aria-hidden
          className={cn(
            'hidden whitespace-nowrap font-sans text-xs leading-4 [@container(min-width:90px)_and_(min-height:90px)]:block',
            red ? 'text-sm font-semibold text-decrease' : 'font-normal text-textTertiary'
          )}
        >
          {word}
        </span>
      </span>
    </span>
  );
}
