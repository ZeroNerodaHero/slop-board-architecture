import { useLayoutEffect, useRef } from 'react';

import { pressTime } from '@/infra/double-press';
import { type Spot, SwapGuard } from '@/infra/swap-guard';

const PRESS_KEYS = ['Enter', ' '];
const guard = new SwapGuard();

const spotOf = (e: MouseEvent): Spot => (e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null);
const stop = (e: Event) => {
  e.preventDefault();
  e.stopPropagation();
};

window.addEventListener('pointerdown', (e) => guard.point(spotOf(e), pressTime(e)), { capture: true });
window.addEventListener(
  'keydown',
  (e) => {
    if (PRESS_KEYS.includes(e.key) && guard.key(e.repeat, pressTime(e))) stop(e);
  },
  { capture: true }
);
window.addEventListener(
  'click',
  (e) => {
    if (e.isTrusted && guard.click(spotOf(e), pressTime(e))) stop(e);
  },
  { capture: true }
);

const focusedNow = () => (document.activeElement === document.body ? null : document.activeElement);

export function guardLanding() {
  guard.swap(performance.now());
  requestAnimationFrame(() => guard.drawn(performance.now()));
}

export function useSwapGuard(editing: boolean) {
  const shown = useRef(false);
  const focused = focusedNow();
  useLayoutEffect(() => {
    if (shown.current === editing) return;
    shown.current = editing;
    guard.swap(performance.now(), focused !== null && focused === focusedNow());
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
