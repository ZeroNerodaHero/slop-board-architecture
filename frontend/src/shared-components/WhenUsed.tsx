import { type ReactNode, Suspense, useState } from 'react';

import { InUse } from '@/shared-components/lazy-part';

export function WhenUsed({ on, fallback = null, children }: { on: boolean; fallback?: ReactNode; children: ReactNode }) {
  const [used, setUsed] = useState(on);
  if (on && !used) setUsed(true);
  if (!used) return null;
  return (
    <InUse value={on}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </InUse>
  );
}
