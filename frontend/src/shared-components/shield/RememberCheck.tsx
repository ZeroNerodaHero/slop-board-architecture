import { useAtomValue } from 'jotai';

import { setShieldRemember, shieldRememberAtom } from '@/infra/atoms/shield-atoms';
import { Checkbox } from '@/shared-components/user-modal/parts';
import { cn } from '@/utils/cn';

export const REMEMBER_LABEL = 'remember passkey';

export function RememberCheck({ id, className }: { id?: string; className?: string }) {
  const on = useAtomValue(shieldRememberAtom);
  return (
    <label htmlFor={id} className={cn('relative flex shrink-0 items-center gap-2 text-sm font-semibold text-textPrimary', className)}>
      <Checkbox id={id} checked={on} tabIndex={id ? undefined : -1} onChange={(e) => void setShieldRemember(e.target.checked)} />
      {REMEMBER_LABEL}
    </label>
  );
}
