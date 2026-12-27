export interface Spot {
  x: number;
  y: number;
}

export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const FRESH_MS = 120;
const STEP_PX = 3;

export function headsFor(from: Spot, to: Spot, area: Area): boolean {
  let near = 0;
  let far = Infinity;
  for (const [at, step, low, high] of [
    [to.x, to.x - from.x, area.left, area.right],
    [to.y, to.y - from.y, area.top, area.bottom]
  ] as const) {
    if (step === 0) {
      if (at < low || at > high) return false;
      continue;
    }
    const [a, b] = [(low - at) / step, (high - at) / step];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return far !== Infinity && near <= far;
}

export function watchAim(target: () => HTMLElement | null): { aiming: () => boolean; stop: () => void } {
  let from: Spot | null = null;
  let to: Spot | null = null;
  let at = 0;
  const onMove = (e: PointerEvent) => {
    const now = { x: e.clientX, y: e.clientY };
    if (to && Math.hypot(now.x - to.x, now.y - to.y) < STEP_PX) return;
    from = to;
    to = now;
    at = performance.now();
  };
  window.addEventListener('pointermove', onMove, { capture: true, passive: true });
  return {
    aiming: () => {
      const el = target();
      return !!el && !!from && !!to && performance.now() - at < FRESH_MS && headsFor(from, to, el.getBoundingClientRect());
    },
    stop: () => window.removeEventListener('pointermove', onMove, { capture: true })
  };
}
