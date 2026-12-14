import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const CHIP = 'inline-flex shrink-0 items-center rounded-control border px-1.5 align-middle text-[11px] font-medium leading-4';

export function AltChip({ id, className }: { id?: string; className?: string }) {
  return (
    <Tooltip content="shares a network with a banned account">
      <span
        id={id}
        data-possible-alt=""
        tabIndex={0}
        className={cn(CHIP, 'border-caution/50 text-caution focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue', className)}
      >
        possible alt
      </span>
    </Tooltip>
  );
}

export function IpBannedChip({ id, className }: { id?: string; className?: string }) {
  return (
    <span id={id} data-ip-banned="" className={cn(CHIP, 'border-decrease/50 text-decrease', className)}>
      ip banned
    </span>
  );
}
