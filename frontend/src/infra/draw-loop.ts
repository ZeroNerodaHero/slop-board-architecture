const FRAME_MS = 30;
const CALM_MS = 60;
const CALM_DRAWS = 15;

export function drawWhileSeen(el: Element, draw: (now: number) => boolean): () => void {
  const win = el.ownerDocument.defaultView ?? window;
  let frame = 0;
  let timer = 0;
  let last = -Infinity;
  let still = 0;
  let seen = false;
  const stop = () => {
    win.cancelAnimationFrame(frame);
    win.clearTimeout(timer);
    frame = 0;
    timer = 0;
  };
  const next = () => {
    stop();
    if (!seen) return;
    if (still < CALM_DRAWS) frame = win.requestAnimationFrame(look);
    else timer = win.setTimeout(() => look(win.performance.now()), CALM_MS);
  };
  const look = (now: number) => {
    if (still >= CALM_DRAWS || now - last >= FRAME_MS) {
      last = now;
      still = draw(now) ? 0 : still + 1;
    }
    next();
  };
  const show = (on: boolean) => {
    if (seen === on) return;
    seen = on;
    still = 0;
    next();
  };
  if (typeof IntersectionObserver === 'undefined') {
    show(true);
    return stop;
  }
  const watch = new IntersectionObserver((entries) => show(entries.at(-1)?.isIntersecting ?? false));
  watch.observe(el);
  return () => {
    watch.disconnect();
    show(false);
  };
}
