import type { ReactNode } from 'react';

import { CallBarSlot } from '@/shared-components/PageFrame';
import { PhoneYou } from '@/shared-components/PhoneYou';

export function PhoneTop({ children }: { children: ReactNode }) {
  return (
    <div className="shrink-0">
      <header className="relative flex h-[calc(3.25rem+var(--safe-top,0px))] items-stretch bg-background pt-[var(--safe-top,0px)]">
        {children}
        <PhoneYou />
      </header>
      <CallBarSlot />
    </div>
  );
}
