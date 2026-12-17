import { RiTimeLine } from '@remixicon/react';

import { renameChip, renameTip } from '@/infra/group-rename';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

interface RenameClockProps {
  seconds: number;
  what?: string;
  id?: string;
  className?: string;
}

export function RenameClock({ seconds, what, id, className }: RenameClockProps) {
  const tip = renameTip(seconds, what);
  return (
    <Tooltip content={tip}>
      <span
        id={id}
        role="img"
        aria-label={tip}
        tabIndex={0}
        className={cn(
          'inline-flex w-14 shrink-0 items-center justify-center gap-1 h-7 rounded-control text-xs font-medium tabular-nums text-textTertiary hover:text-textPrimary focus-visible:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue',
          className
        )}
      >
        <RiTimeLine aria-hidden size={14} className="shrink-0" />
        {renameChip(seconds)}
      </span>
    </Tooltip>
  );
}
