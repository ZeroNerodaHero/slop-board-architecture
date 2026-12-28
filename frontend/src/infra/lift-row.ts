export const SLIDE_MS = 160;
const EDGE_PX = 48;
const EDGE_REST_PX = 12;
const EDGE_SPEED = 0.9;
const FRAME_MS = 16;
const LATE_MS = 50;
const SETTLED_MS = SLIDE_MS + 100;
const SLIDE = 'lift-slide';
const SLIDES = `transform ${SLIDE_MS}ms ease-out`;

export const stillMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const rowsOf = (list: HTMLElement) => Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-reorder-item]'));

const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

const down = (y: number) => `translate3d(0, ${y}px, 0)`;

export interface Stack {
  tops: readonly number[];
  heights: readonly number[];
}

export const gapOf = ({ tops, heights }: Stack): number => (tops.length > 1 ? (tops[1] ?? 0) - (tops[0] ?? 0) - (heights[0] ?? 0) : 0);

export function placeOf({ tops, heights }: Stack, from: number, top: number): number {
  const bottom = top + (heights[from] ?? 0);
  let to = from;
  tops.forEach((start, i) => {
    const middle = start + (heights[i] ?? 0) / 2;
    if (i < from && top < middle) to -= 1;
    if (i > from && bottom > middle) to += 1;
  });
  return to;
}

export function shiftOf(i: number, from: number, to: number, room: number): number {
  if (i > from && i <= to) return -room;
  if (i < from && i >= to) return room;
  return 0;
}

export function scrollStep({ low, high, start, now, ms }: { low: number; high: number; start: number; now: number; ms: number }): number {
  const above = Math.min(start, low + EDGE_PX) - now;
  const below = now - Math.max(start, high - EDGE_PX);
  const depth = within(Math.max(above, below) / EDGE_PX, 0, 1);
  if (!depth) return 0;
  const by = Math.max(1, Math.round(depth * EDGE_SPEED * Math.min(ms, LATE_MS)));
  return above > 0 ? -by : by;
}

function drawnShift(row: HTMLElement): number {
  const { transform } = getComputedStyle(row);
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
}

function stopSlide(row: HTMLElement) {
  for (const slide of row.getAnimations()) if (slide.id === SLIDE) slide.cancel();
}

function slideFrom(row: HTMLElement, by: number, above: boolean) {
  const slide = row.animate([{ transform: down(by) }, { transform: down(0) }], { duration: SLIDE_MS, easing: 'ease-out' });
  slide.id = SLIDE;
  if (!above) return;
  row.style.zIndex = '1';
  const done = () => {
    row.style.zIndex = '';
  };
  slide.onfinish = done;
  slide.oncancel = done;
}

function paneOf(list: HTMLElement): HTMLElement | null {
  for (let el = list.parentElement; el; el = el.parentElement) if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
  return null;
}

function swallowClick(pointerId: number): AbortController {
  const off = new AbortController();
  const listen = { capture: true, signal: off.signal };
  const lifted = (e: PointerEvent) => {
    if (e.pointerId === pointerId) setTimeout(() => off.abort());
  };
  window.addEventListener(
    'click',
    (e) => {
      if (e.detail === 0) return;
      e.preventDefault();
      e.stopPropagation();
      off.abort();
    },
    listen
  );
  window.addEventListener('pointerup', lifted, listen);
  window.addEventListener('pointercancel', lifted, listen);
  window.addEventListener('pointerdown', () => off.abort(), listen);
  return off;
}

export interface Landing {
  key: string;
  spots: Map<string, number>;
  tops: Map<string, number>;
}

export interface Lift {
  stop: (how: 'keep' | 'back' | 'gone') => Landing;
}

export interface LiftStart {
  list: HTMLElement;
  key: string;
  pointerId: number;
  y: number;
  onPlace: (to: number) => void;
  onEnd: (keep: boolean) => void;
}

export function liftRow({ list, key, pointerId, y, onPlace, onEnd }: LiftStart): Lift | null {
  const rows = rowsOf(list);
  const from = rows.findIndex((row) => row.dataset.reorderItem === key);
  const held = rows[from];
  if (!held) return null;
  try {
    list.setPointerCapture(pointerId);
  } catch {
    return null;
  }

  const lead = drawnShift(held);
  rows.forEach(stopSlide);
  const pane = paneOf(list);
  const paneBox = pane?.getBoundingClientRect();
  const low = Math.max(0, paneBox?.top ?? 0);
  const high = Math.min(window.innerHeight, paneBox?.bottom ?? 0);
  const { top: listTop, bottom: listBottom } = list.getBoundingClientRect();
  const boxes = rows.map((row) => row.getBoundingClientRect());
  const stack = { tops: boxes.map((box) => box.top - listTop), heights: boxes.map((box) => box.height) };
  const home = stack.tops[from] ?? 0;
  const height = stack.heights[from] ?? 0;
  const gap = gapOf(stack);
  const room = height + gap;
  const least = (stack.tops[0] ?? 0) - home;
  const most = (stack.tops.at(-1) ?? 0) + (stack.heights.at(-1) ?? 0) - height - home;
  const scrollStart = pane?.scrollTop ?? 0;
  const scrollMost = pane ? pane.scrollHeight - pane.clientHeight : 0;
  const slides = !stillMotion();
  const stirred: number[] = [];
  let scroll = scrollStart;
  let now = y;
  let at = 0;
  let to = from;
  let frame = 0;
  let last = 0;

  const put = () => {
    const next = within(lead + now - y + scroll - scrollStart, least, most);
    if (next !== at) held.style.transform = down(next);
    at = next;
    const place = placeOf(stack, from, home + at);
    if (place === to) return;
    rows.forEach((row, i) => {
      const by = shiftOf(i, from, place, room);
      if (i === from || by === shiftOf(i, from, to, room)) return;
      if (slides) {
        row.style.transition = SLIDES;
        stirred[i] = performance.now();
      }
      row.style.transform = by ? down(by) : '';
    });
    to = place;
    onPlace(to);
  };

  const scrolls = (ms: number): boolean => {
    if (!pane) return false;
    const by = scrollStep({ low, high, start: y, now, ms });
    const passed = scroll - scrollStart;
    const left = by < 0 ? Math.min(scroll, low + EDGE_REST_PX - listTop + passed) : Math.min(scrollMost - scroll, listBottom - passed - high + EDGE_REST_PX);
    if (!by || left < 1) return false;
    scroll += Math.sign(by) * Math.min(Math.abs(by), Math.floor(left));
    pane.scrollTop = scroll;
    return true;
  };

  const draw = (time: number) => {
    const more = scrolls(last ? time - last : FRAME_MS);
    last = more ? time : 0;
    frame = more ? requestAnimationFrame(draw) : 0;
    put();
  };
  const ask = () => {
    frame ||= requestAnimationFrame(draw);
  };

  const shiftNow = (i: number): number => {
    const row = rows[i];
    if (i === from) return at;
    return row?.isConnected && performance.now() - (stirred[i] ?? -Infinity) < SETTLED_MS ? drawnShift(row) : shiftOf(i, from, to, room);
  };

  const off = new AbortController();
  const listen = { capture: true, signal: off.signal };
  const clicks = swallowClick(pointerId);
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerId !== pointerId) return;
      now = e.clientY;
      ask();
    },
    listen
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId !== pointerId) return;
      now = e.clientY;
      put();
      onEnd(true);
    },
    listen
  );
  window.addEventListener('pointercancel', (e) => e.pointerId === pointerId && onEnd(false), listen);
  window.addEventListener('pointerdown', (e) => e.pointerId !== pointerId && onEnd(false), listen);
  list.addEventListener('lostpointercapture', (e) => e.target === list && e.pointerId === pointerId && onEnd(false), listen);
  document.addEventListener('visibilitychange', () => document.hidden && onEnd(false), listen);
  pane?.addEventListener(
    'scroll',
    () => {
      scroll = pane.scrollTop;
      ask();
    },
    { passive: true, signal: off.signal }
  );
  const sizes = new Map<Element, string>();
  const sized = new ResizeObserver((entries) => {
    const changed = entries.filter(({ target, contentRect }) => {
      const size = `${contentRect.width} ${contentRect.height}`;
      const was = sizes.get(target);
      sizes.set(target, size);
      return was !== undefined && was !== size;
    });
    if (changed.length) onEnd(false);
  });
  sized.observe(list);
  if (pane) sized.observe(pane);

  list.style.cursor = 'grabbing';
  held.style.transform = down(lead);
  at = lead;

  return {
    stop(how) {
      off.abort();
      if (how === 'gone' || document.hidden) clicks.abort();
      cancelAnimationFrame(frame);
      frame = 0;
      sized.disconnect();
      sizes.clear();
      list.style.cursor = '';
      if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId);
      const names = rows.map((row) => row.dataset.reorderItem ?? '');
      const spots = new Map(names.map((name, i) => [name, (stack.tops[i] ?? 0) + shiftNow(i)]));
      const order = names.map((_, i) => i).filter((i) => i !== from);
      order.splice(how === 'keep' ? to : from, 0, from);
      const tops = new Map<string, number>();
      let top = stack.tops[0] ?? 0;
      for (const i of order) {
        tops.set(names[i] ?? '', top);
        top += (stack.heights[i] ?? 0) + gap;
      }
      return { key, spots, tops };
    }
  };
}

function topsNow(list: HTMLElement, rows: HTMLElement[]): number[] {
  const { top } = list.getBoundingClientRect();
  return rows.map((row) => row.getBoundingClientRect().top - top);
}

export function landRows(list: HTMLElement, { key, spots, tops }: Landing) {
  const rows = rowsOf(list);
  for (const { style } of rows) if (style.transform || style.transition) style.transform = style.transition = '';
  if (stillMotion()) return;
  const names = rows.map((row) => row.dataset.reorderItem ?? '');
  const known = names.length === tops.size && [...tops.keys()].every((name, i) => name === names[i]);
  const ends = known ? [...tops.values()] : topsNow(list, rows);
  rows.forEach((row, i) => {
    const name = names[i] ?? '';
    const by = (spots.get(name) ?? NaN) - (ends[i] ?? 0);
    if (Math.abs(by) >= 0.5) slideFrom(row, by, name === key);
  });
}

export function slideReordered(list: HTMLElement, was: readonly string[]) {
  if (stillMotion()) return;
  const rows = rowsOf(list);
  const drawn = rows.map(drawnShift);
  rows.forEach(stopSlide);
  const tops = topsNow(list, rows);
  const heights = rows.map((row) => row.getBoundingClientRect().height);
  const gap = gapOf({ tops, heights });
  const at = new Map(rows.map((row, i) => [row.dataset.reorderItem ?? '', i]));
  let y = tops[0] ?? 0;
  const moves = was.flatMap((key) => {
    const i = at.get(key);
    const row = i === undefined ? undefined : rows[i];
    if (i === undefined || !row) return [];
    const by = y + (drawn[i] ?? 0) - (tops[i] ?? 0);
    y += (heights[i] ?? 0) + gap;
    return [{ row, by }];
  });
  for (const { row, by } of moves) if (Math.abs(by) >= 0.5) slideFrom(row, by, false);
}
