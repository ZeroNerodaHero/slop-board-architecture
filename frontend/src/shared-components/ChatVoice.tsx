import { LIVE_BARS } from '@/shared-components/useVoiceRecorder';
import { cn } from '@/utils/cn';

export function LiveBars({ levels, tall = 18, className }: { levels: readonly number[]; tall?: number; className?: string }) {
  const empty = Math.max(0, LIVE_BARS - levels.length);
  return (
    <span aria-hidden className={cn('relative flex min-w-0 flex-1 items-center justify-between gap-px overflow-hidden', className)} style={{ height: tall }}>
      {Array.from({ length: LIVE_BARS }, (_, i) => {
        const v = i < empty ? undefined : levels[i - empty];
        return (
          <span
            key={i}
            className={cn('block w-0.5 shrink-0 rounded-control', v === undefined ? 'bg-secondaryStroke' : 'bg-decrease')}
            style={{ height: v === undefined ? 3 : Math.round(3 + Math.min(1, Math.max(0, v)) * (tall - 3)) }}
          />
        );
      })}
    </span>
  );
}
