import type { ReactNode } from 'react';

import { saveKeys } from '@/infra/save-shortcut';
import { Tooltip, type TooltipAt } from '@/shared-components/Tooltip';
import { MAC } from '@/shared-components/useSaveShortcut';

export const KBD = 'shrink-0 rounded-control border border-primaryStroke bg-backgroundSecondary px-1.5 font-sans text-[10px] font-semibold leading-4 text-textTertiary';

export function SaveHint({ label = 'save' }: { label?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      <kbd className={KBD}>{saveKeys(MAC)}</kbd>
    </span>
  );
}

export function SaveTip({ label, at, children }: { label?: ReactNode; at?: TooltipAt; children: ReactNode }) {
  return (
    <Tooltip content={<SaveHint label={label} />} at={at}>
      {children}
    </Tooltip>
  );
}
