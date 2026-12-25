import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { holdEscape } from '@/infra/window-escape';

export const LET_GO_MS = 10_000;

export function useWindowHold(busy: boolean, progress?: number): boolean {
  const [free, setFree] = useState(busy);
  if (!busy && free) setFree(false);
  useEffect(() => {
    if (!busy || free) return;
    const timer = setTimeout(() => setFree(true), LET_GO_MS);
    return () => clearTimeout(timer);
  }, [busy, free, progress]);
  return busy && !free;
}

export function useEscapeHold(dialogRef: RefObject<HTMLDialogElement | null>, refuses: boolean): void {
  useLayoutEffect(() => (refuses && dialogRef.current ? holdEscape(dialogRef.current) : undefined), [dialogRef, refuses]);
}

export function useWindowUp(up = true): RefObject<boolean> {
  const here = useRef(false);
  useLayoutEffect(() => {
    here.current = up;
    return () => {
      here.current = false;
    };
  }, [up]);
  return here;
}
