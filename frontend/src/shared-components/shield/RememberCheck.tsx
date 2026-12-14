import { useAtomValue } from 'jotai';

import { setShieldRemember, shieldRememberAtom } from '@/infra/atoms/shield-atoms';
import { Checkbox } from '@/shared-components/user-modal/parts';
import { cn } from '@/utils/cn';

export const REMEMBER_LABEL = 'remember on this device';
export const REMEMBER_WARNING = 'anyone using this browser can read your shielded chats. uncheck on shared computers.';
export const REMEMBER_SLOT = 'h-16';

export function RememberCheck({ id, className }: { id?: string; className?: string }) {
  const on = useAtomValue(shieldRememberAtom);
  const hint = id ? `${id}-hint` : undefined;
  return (
    <div className={cn('relative flex shrink-0 flex-col gap-1', REMEMBER_SLOT, className)}>
      <label htmlFor={id} className="relative flex items-center gap-2 text-sm font-semibold text-textPrimary">
        <Checkbox id={id} checked={on} aria-describedby={hint} tabIndex={id ? undefined : -1} onChange={(e) => void setShieldRemember(e.target.checked)} />
        {REMEMBER_LABEL}
      </label>
      <p id={hint} className="text-xs text-textTertiary">
        {REMEMBER_WARNING}
      </p>
    </div>
  );
}
