const QUIET_MS = 150;
const RENEW_MS = 300;
const NOTCH_PX = 4;
const ROLL_PX = 20;
const LINE_PX = 16;
const LOCK_PX = 10;
const SWIPE_PX = 48;
const FLICK_PX = 20;
const FLICK = 0.4;
const EDGE_PX = 24;

export type Step = -1 | 1;

export function wheelSteps(): (delta: number, now: number) => Step | 0 {
  let last = -Infinity;
  let stepped = 0;
  let sum = 0;
  let low = 0;
  let done = false;
  return (delta, now) => {
    const size = Math.abs(delta);
    const settled = now - stepped > RENEW_MS;
    const renewed = done && size >= ROLL_PX && (sum * delta < 0 || (settled && size > low * 2));
    if (now - last > QUIET_MS || renewed) {
      sum = 0;
      done = false;
    }
    last = now;
    if (done) {
      low = settled ? Math.min(low, size) : Math.max(low, size);
      return 0;
    }
    const notch = sum === 0 && size >= NOTCH_PX;
    sum += delta;
    if (!notch && Math.abs(sum) < ROLL_PX) return 0;
    done = true;
    stepped = now;
    low = size;
    return sum > 0 ? 1 : -1;
  };
}

export function swipeStep(dx: number, ms: number): Step | 0 {
  const far = Math.abs(dx);
  if (far < SWIPE_PX && (far < FLICK_PX || far / Math.max(1, ms) < FLICK)) return 0;
  return dx < 0 ? 1 : -1;
}

const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
const within = (target: EventTarget | null, selector: string) => target instanceof Element && target.closest(selector) !== null;
const isControl = (target: EventTarget | null) => within(target, '[data-media-controls], [role="menu"]');

export function listenSteps(el: HTMLElement, step: (by: Step) => void): () => void {
  const roll = wheelSteps();
  let start: { x: number; y: number; at: number } | null = null;
  let x = 0;
  let across = false;
  let held = false;

  const wheel = (e: WheelEvent) => {
    if (e.ctrlKey || zoomed() || isControl(e.target)) return;
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const by = roll(e.deltaMode === 0 ? delta : delta * LINE_PX, e.timeStamp);
    if (by) step(by);
  };
  const begin = (e: TouchEvent) => {
    const touch = e.touches[0];
    start = null;
    across = false;
    held = false;
    if (!touch || e.touches.length !== 1 || zoomed() || isControl(e.target)) return;
    start = { x: touch.clientX, y: touch.clientY, at: e.timeStamp };
    x = touch.clientX;
    if (Math.min(x, window.innerWidth - x) > EDGE_PX || within(e.target, 'button, a') || !e.cancelable) return;
    held = true;
    e.preventDefault();
  };
  const move = (e: TouchEvent) => {
    const touch = e.touches[0];
    if (!start || !touch) return;
    const dx = Math.abs(touch.clientX - start.x);
    const dy = Math.abs(touch.clientY - start.y);
    if (!across && dx < LOCK_PX && dy < LOCK_PX) return;
    if (!across && dy >= dx) {
      start = null;
      return;
    }
    across = true;
    x = touch.clientX;
    if (e.cancelable) e.preventDefault();
  };
  const end = (e: TouchEvent) => {
    const from = start;
    start = null;
    if (!from) return;
    if (!across) {
      if (held && e.target instanceof HTMLElement) e.target.click();
      return;
    }
    const by = swipeStep(x - from.x, e.timeStamp - from.at);
    if (by) step(by);
  };
  const cancel = () => {
    start = null;
  };

  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('touchstart', begin, { passive: false });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', cancel);
  return () => {
    el.removeEventListener('wheel', wheel);
    el.removeEventListener('touchstart', begin);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', cancel);
  };
}
