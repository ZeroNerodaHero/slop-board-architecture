const FAR = 10;
const SIDE = 20;
const HEARS = { passive: false };
const FIRST = { capture: true, passive: true };

type Two = { x: number; y: number; wide: number; top: number; seen: number | null; how: 'waits' | 'both ways' | 'up and down' | 'browser' };
type Hand = { scroll: (dx: number, dy: number) => void; top: () => number; zoomed: () => boolean; endsPress: () => boolean };

function look(touches: TouchList): { x: number; y: number; wide: number } | null {
  const [a, b] = [touches[0], touches[1]];
  if (!a || !b || touches.length > 2) return null;
  return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, wide: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
}

export function keepFingers(el: HTMLElement, { scroll, top, zoomed, endsPress }: Hand): () => void {
  let two: Two | null = null;
  let refused = false;
  const begin = (e: TouchEvent): Two | null => {
    const now = look(e.touches);
    return now && { ...now, top: top(), seen: null, how: 'waits' };
  };
  const onLand = (e: TouchEvent) => {
    two = begin(e);
    if (e.touches.length === 1) refused = false;
  };
  const onStart = (e: TouchEvent) => {
    const [one] = e.touches;
    if (e.touches.length === 1 && one && (one.clientX < SIDE || one.clientX > window.innerWidth - SIDE)) e.preventDefault();
  };
  const howFor = (e: TouchEvent, was: Two, now: { x: number; y: number; wide: number }): Two['how'] => {
    const moved = Math.hypot(now.x - was.x, now.y - was.y);
    const pinched = Math.abs(now.wide - was.wide);
    if (pinched > FAR && pinched > moved) return 'browser';
    if (moved < FAR || was.seen === e.timeStamp) return 'waits';
    if (refused || (e.cancelable && (zoomed() || was.seen !== null))) return 'both ways';
    if (!e.cancelable) return zoomed() ? 'up and down' : 'browser';
    was.seen = e.timeStamp;
    return 'waits';
  };
  const onMove = (e: TouchEvent) => {
    if (e.touches.length === 1 && e.cancelable) {
      e.preventDefault();
      refused = true;
    }
    const now = look(e.touches);
    two = now && (two ?? begin(e));
    if (!now || !two) return;
    if (two.how === 'waits') two.how = howFor(e, two, now);
    if (two.how === 'up and down' && Math.abs(top() - two.top) > 1) two.how = 'browser';
    if (two.how === 'waits' || two.how === 'browser') return;
    if (two.how === 'both ways' && e.cancelable) {
      e.preventDefault();
      refused = true;
    }
    scroll(two.how === 'both ways' ? two.x - now.x : 0, two.y - now.y);
    Object.assign(two, now, { top: top() });
  };
  const onEnd = (e: TouchEvent) => {
    two = null;
    if (endsPress() && e.cancelable) e.preventDefault();
  };
  window.addEventListener('touchstart', onLand, FIRST);
  el.addEventListener('touchstart', onStart, HEARS);
  el.addEventListener('touchmove', onMove, HEARS);
  el.addEventListener('touchend', onEnd, HEARS);
  return () => {
    window.removeEventListener('touchstart', onLand, FIRST);
    el.removeEventListener('touchstart', onStart);
    el.removeEventListener('touchmove', onMove);
    el.removeEventListener('touchend', onEnd);
  };
}
