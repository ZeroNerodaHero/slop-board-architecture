import type { CSSProperties, ReactNode } from 'react';

import { closers, signPieces } from '@/shared-components/direction-marks';

export function ClosedText({ text, children = signPieces(text) }: { text: string; children?: ReactNode }) {
  const close = closers(text);
  if (!close) return <>{children}</>;
  return (
    <span className="after:content-[var(--close)]" style={{ '--close': `'${close}'` } as CSSProperties}>
      {children}
    </span>
  );
}
