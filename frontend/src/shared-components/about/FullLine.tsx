import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { BOX_FULL, END_LEFT_OUT } from '@/infra/about-finish';
import type { Full } from '@/infra/title-edit';
import { cn } from '@/utils/cn';

export const COUNTED = 'text-[11px] font-normal tabular-nums';
export const PLATE =
  'flex max-w-[calc(100%+0.5rem)] items-end gap-1.5 -mx-1 -my-0.5 rounded-[min(var(--r-control),3px)] bg-background/[0.97] px-1 py-0.5';

type Told = { what: Full | null; nth: number };

export function useFull(): [Told, (what: Full | null) => void] {
  const [full, setFull] = useState<Told>({ what: null, nth: 0 });
  const onFull = useCallback((what: Full | null) => setFull(({ nth }) => ({ what, nth: nth + 1 })), []);
  return [full, onFull];
}

function FullNote({ what, lines, hug }: { what: Full; lines: number; hug: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const tall = () => el.offsetHeight > (lines + 0.5) * parseFloat(getComputedStyle(el).lineHeight);
    setShort(tall());
    const watch = new ResizeObserver(() => flushSync(() => setShort(tall())));
    watch.observe(el);
    return () => watch.disconnect();
  }, [lines]);
  return (
    <>
      <span ref={ref} className={cn('block', short && 'pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 opacity-0', short && hug && 'pr-14')}>
        {what === 'words' ? END_LEFT_OUT : BOX_FULL}
      </span>
      {short && <span aria-hidden>{BOX_FULL}</span>}
    </>
  );
}

export function FullLine({ id, full, lines, hug = false, className }: { id: string; full: Told; lines: number; hug?: boolean; className: string }) {
  return (
    <span id={id} role="status" className={cn(COUNTED, '!text-decrease relative min-w-0 flex-1 text-right normal-case tracking-normal', hug && 'static flex-initial empty:-mr-1.5', className)}>
      {full.what && <FullNote key={full.nth} what={full.what} lines={lines} hug={hug} />}
    </span>
  );
}
