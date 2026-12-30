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
const LISTEN_MS = 20;
const HEARD_MS = 40;
const PACE_MS = 80;
const REST_MS = 60;
const FLOW_MS = 20;
const SAME_CLOCK_MS = 10_000;

export type Step = -1 | 1;

export function heardClock(
  now: () => number = () => performance.now(),
  later: (run: () => void, ms: number) => unknown = (run, ms) => setTimeout(run, ms)
): () => number {
  let heard = 0;
  let at = now();
  let until = 0;
  let listening = false;
  const read = () => {
    const passed = now() - at;
    at += passed;
    heard += listening ? Math.min(passed, HEARD_MS) : passed;
    return heard;
  };
  const listen = () => {
    listening = read() < until;
    if (listening) later(listen, LISTEN_MS);
  };
  return () => {
    const time = read();
    until = time + RENEW_MS;
    if (!listening) later(listen, LISTEN_MS);
    listening = true;
    return time;
  };
}

export function wheelSteps(): (delta: number, now: number, made?: number) => Step | 0 {
  let last = -Infinity;
  let lastMade = -Infinity;
  let opened = 0;
  let stepped = 0;
  let steppedMade = 0;
  let sum = 0;
  let low = 0;
  let done = false;
  return (delta, now, made = now) => {
    const size = Math.abs(delta);
    const notched = size >= ROLL_PX && size === opened && made - lastMade > QUIET_MS;
    const flowing = made >= lastMade && made - lastMade <= FLOW_MS;
    const sameClock = steppedMade > 0 && made >= steppedMade && made - steppedMade < SAME_CLOCK_MS;
    const settled = (flowing && sameClock ? made - steppedMade : now - stepped) > RENEW_MS;
    const renewed = done && size >= ROLL_PX && (sum * delta < 0 || (settled && size > low * 2));
    if (now - last > QUIET_MS || notched || renewed) {
      sum = 0;
      done = false;
    }
    last = now;
    lastMade = made;
    if (done) {
      low = settled ? Math.min(low, size) : Math.max(low, size);
      return 0;
    }
    const notch = sum === 0 && size >= NOTCH_PX;
    sum += delta;
    if (!notch && Math.abs(sum) < ROLL_PX) return 0;
    done = true;
    opened = notch ? size : 0;
    stepped = now;
    steppedMade = made;
    low = size;
    return sum > 0 ? 1 : -1;
  };
}

export function swipeStep(dx: number, ms: number): Step | 0 {
  const far = Math.abs(dx);
  if (far < SWIPE_PX && (far < FLICK_PX || far / Math.max(1, ms) < FLICK)) return 0;
  return dx < 0 ? 1 : -1;
}

interface Mark {
  x: number;
  at: number;
}

export function paceOf(marks: readonly Mark[], now: number): number {
  const last = marks.at(-1);
  if (!last || now - last.at > REST_MS) return 0;
  const first = marks.find((mark) => last.at - mark.at <= PACE_MS)!;
  return last.at > first.at ? (last.x - first.x) / (last.at - first.at) : 0;
}

export interface Hand {
  hold: () => boolean;
  follow: (dx: number) => void;
  leave: (by: Step | 0, speed: number) => void;
}

const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
const within = (target: EventTarget | null, selector: string) => target instanceof Element && target.closest(selector) !== null;
const isControl = (target: EventTarget | null) => within(target, '[data-media-controls], [role="menu"]');

export function listenSteps(el: HTMLElement, step: (by: Step) => void, hand: Hand): () => void {
  const roll = wheelSteps();
  const heard = heardClock();
  let start: { x: number; y: number; at: number } | null = null;
  let x = 0;
  let from = 0;
  let marks: Mark[] = [];
  let across = false;
  let held = false;
  let caught = false;

  const wheel = (e: WheelEvent) => {
    if (e.ctrlKey || zoomed() || isControl(e.target)) return;
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const by = roll(e.deltaMode === 0 ? delta : delta * LINE_PX, heard(), e.timeStamp);
    if (by) step(by);
  };
  const cancel = () => {
    if (start) hand.leave(0, 0);
    start = null;
  };
  const begin = (e: TouchEvent) => {
    const touch = e.touches[0];
    cancel();
    across = false;
    held = false;
    if (!touch || e.touches.length !== 1 || zoomed() || isControl(e.target)) return;
    start = { x: touch.clientX, y: touch.clientY, at: e.timeStamp };
    x = touch.clientX;
    marks = [{ x, at: e.timeStamp }];
    const pressed = within(e.target, 'button, a');
    caught = hand.hold() && !pressed;
    if (Math.min(x, window.innerWidth - x) > EDGE_PX || pressed || !e.cancelable) return;
    held = true;
    e.preventDefault();
  };
  const move = (e: TouchEvent) => {
    const touch = e.touches[0];
    if (!start || !touch) return;
    const dx = Math.abs(touch.clientX - start.x);
    const dy = Math.abs(touch.clientY - start.y);
    if (!across && dx < LOCK_PX && dy < LOCK_PX) return;
    if (!across && dy >= dx) return cancel();
    x = touch.clientX;
    if (!across) from = start.x + Math.sign(x - start.x) * LOCK_PX;
    across = true;
    marks = [...marks.filter((mark) => e.timeStamp - mark.at <= PACE_MS), { x, at: e.timeStamp }];
    if (e.cancelable) e.preventDefault();
    hand.follow(x - from);
  };
  const end = (e: TouchEvent) => {
    const began = start;
    if (!began || !across) {
      cancel();
      if (began && caught && e.cancelable) e.preventDefault();
      else if (began && held && e.target instanceof HTMLElement) e.target.click();
      return;
    }
    start = null;
    hand.leave(swipeStep(x - began.x, e.timeStamp - began.at), paceOf(marks, e.timeStamp));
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
