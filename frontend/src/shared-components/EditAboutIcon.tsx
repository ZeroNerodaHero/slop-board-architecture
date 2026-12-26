import { RiPencilLine } from '@remixicon/react';
import type { Ref } from 'react';

import { Button } from '@/shared-components/Button';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

interface EditAboutIconProps {
  id: string;
  ref?: Ref<HTMLButtonElement>;
  pending: boolean;
  disabled?: boolean;
  opening?: boolean;
  className: string;
  dotClassName: string;
  onClick: () => void;
}

export function EditAboutIcon({ id, ref, pending, disabled, opening = false, className, dotClassName, onClick }: EditAboutIconProps) {
  return (
    <Tooltip content={pending ? 'draft not published' : 'edit about'}>
      <Button id={id} ref={ref} size="sm" variant="primary" disabled={disabled} aria-busy={opening || undefined} className={className} aria-label={pending ? 'edit about, draft waiting' : 'edit about'} onClick={onClick}>
        <RiPencilLine size={18} aria-hidden className={opening ? 'motion-safe:animate-pulse' : undefined} />
        {pending && <span id={`${id}-draft`} aria-hidden className={cn('absolute size-3 rounded-control border-2 bg-caution', dotClassName)} />}
      </Button>
    </Tooltip>
  );
}
