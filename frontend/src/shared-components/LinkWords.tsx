import type { CSSProperties, ReactNode } from 'react';

import { closers, openers } from '@/shared-components/direction-marks';

function Apart({ text, children }: { text: string; children: ReactNode }) {
  const [open, close] = [openers(text), closers(text)];
  if (!open && !close) return <bdi dir="ltr">{children}</bdi>;
  return (
    <bdi dir="ltr" className="before:content-[var(--open)] after:content-[var(--close)]" style={{ '--open': `'${open}'`, '--close': `'${close}'` } as CSSProperties}>
      {children}
    </bdi>
  );
}

export function LinkWords({ text, host, apart = !!host, children = text }: { text: string; host: string | null; apart?: boolean; children?: ReactNode }) {
  return (
    <>
      {apart ? <Apart text={text}>{children}</Apart> : children}
      {host && <bdi dir="ltr" className="text-textTertiary">{` (${host})`}</bdi>}
    </>
  );
}
