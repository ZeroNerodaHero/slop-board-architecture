import { type RefObject, useLayoutEffect, useRef } from 'react';

interface Flip {
  ms: number;
  easing: string;
  grow?: 'x' | 'y';
}

interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function flipFrom(was: Place, now: Place, held: { x: number; y: number; sx: number; sy: number }, grow?: 'x' | 'y'): string | null {
  const x = was.x + held.x - now.x;
  const y = was.y + held.y - now.y;
  const sx = grow === 'x' && now.w > 0 ? (was.w * held.sx) / now.w : 1;
  const sy = grow === 'y' && now.h > 0 ? (was.h * held.sy) / now.h : 1;
  if (x === 0 && y === 0 && sx === 1 && sy === 1) return null;
  return `translate(${x}px, ${y}px) scale(${sx}, ${sy})`;
}

export function useFlip(ref: RefObject<HTMLElement | null>, key: unknown, { ms, easing, grow }: Flip) {
  const last = useRef<Place | null>(null);
  const moving = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      last.current = null;
      return;
    }
    const was = last.current;
    const now = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    last.current = now;
    if (!was || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const running = moving.current?.playState === 'running';
    const held = running ? new DOMMatrixReadOnly(getComputedStyle(el).transform) : null;
    const from = flipFrom(was, now, { x: held?.e ?? 0, y: held?.f ?? 0, sx: held?.a ?? 1, sy: held?.d ?? 1 }, grow);
    moving.current?.cancel();
    if (from) moving.current = el.animate([{ transform: from, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: ms, easing });
  }, [ref, key, ms, easing, grow]);
}
