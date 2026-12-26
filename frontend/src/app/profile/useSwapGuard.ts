import { useLayoutEffect, useRef } from 'react';

import { type Spot, SwapGuard } from '@/infra/swap-guard';

const PRESS_KEYS = ['Enter', ' '];
const guard = new SwapGuard();

const began = (e: Event) => {
  const now = performance.now();
  return e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now;
};
const spotOf = (e: MouseEvent): Spot => (e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null);
const stop = (e: Event) => {
  e.preventDefault();
  e.stopPropagation();
};

window.addEventListener('pointerdown', (e) => guard.point(spotOf(e), began(e)), { capture: true });
window.addEventListener(
  'keydown',
  (e) => {
    if (PRESS_KEYS.includes(e.key) && guard.key(e.repeat, began(e))) stop(e);
  },
  { capture: true }
);
window.addEventListener(
  'click',
  (e) => {
    if (e.isTrusted && guard.click(spotOf(e), began(e))) stop(e);
  },
  { capture: true }
);

export function useSwapGuard(editing: boolean) {
  const shown = useRef(false);
  useLayoutEffect(() => {
    if (shown.current === editing) return;
    shown.current = editing;
    guard.swap(performance.now());
    const frame = requestAnimationFrame(() => guard.drawn(performance.now()));
    return () => cancelAnimationFrame(frame);
  }, [editing]);
  useLayoutEffect(
    () => () => {
      shown.current = false;
      guard.end(performance.now());
    },
    []
  );
}
