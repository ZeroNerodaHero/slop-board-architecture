export type Place = { id: string; top: number }[];

export function placeIn(el: HTMLElement): Place {
  const box = el.getBoundingClientRect();
  const rows = [...el.querySelectorAll<HTMLElement>('[data-id]')].map((row) => ({ id: row.dataset.id ?? '', top: row.getBoundingClientRect().top - box.top }));
  return rows.filter((row) => row.top >= 0 && row.top < box.height);
}

export type Held = { scroll: number; rows: Place };

export function heldPlace(el: HTMLElement): Held {
  const { top: edge, height } = el.getBoundingClientRect();
  const all = [...el.querySelectorAll<HTMLElement>('[data-id]')];
  const seen = all.flatMap((row, at) => {
    const { top, bottom } = row.getBoundingClientRect();
    return bottom > edge && top < edge + height ? [{ id: row.dataset.id ?? '', top: top - edge, first: at === 0 }] : [];
  });
  const last = (row: { top: number; first: boolean }) => (row.first ? 2 : row.top < 0 ? 1 : 0);
  return { scroll: el.scrollTop, rows: seen.sort((a, b) => last(a) - last(b)).map(({ id, top }) => ({ id, top: top + el.scrollTop })) };
}

export function movedBy(el: HTMLElement, { rows }: Held): number | null {
  for (const { id, top } of rows) {
    const row = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (row) return row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - top;
  }
  return null;
}

type Corrected = HTMLElement & { corrected?: number; readTo?: number };

export const corrected = (el: Corrected): number => el.corrected ?? 0;

export function noteCut(el: Corrected): void {
  const most = el.scrollHeight - el.clientHeight;
  const now = Math.min(el.scrollTop, most) - corrected(el);
  const by = now - (el.readTo ?? now);
  if (by < 0 && el.scrollTop >= most - 1) el.corrected = corrected(el) + by;
  else el.readTo = now;
}

export const liftOf = (list: Element): number => new DOMMatrixReadOnly(getComputedStyle(list).transform).m42;

export function correct(el: Corrected, by: number): boolean {
  const was = el.scrollTop;
  el.scrollBy(0, by);
  el.corrected = corrected(el) + el.scrollTop - was;
  return el.scrollTop !== was;
}

export function backTo(el: HTMLElement, place: Place): void {
  for (const { id, top } of place) {
    const row = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!row) continue;
    const off = row.getBoundingClientRect().top - el.getBoundingClientRect().top - top;
    if (Math.abs(off) > 0.5) correct(el, off);
    return;
  }
}

type Edge = 'top' | 'bottom';

export type Resized = { place: { id: string; at: number }[]; scroll: number; edge: Edge; landed?: boolean };

const byReader = (el: HTMLElement): number => el.scrollTop - corrected(el);

function roomBelow(el: HTMLElement): number {
  const list = el.querySelector('[data-testid="virtuoso-item-list"]');
  return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight - (list ? liftOf(list) : 0));
}

export function offPlace(el: HTMLElement, was: Resized): number | null {
  noteCut(el);
  const { place, scroll, edge, landed } = was;
  for (const { id, at } of place) {
    const row = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!row) continue;
    const off = row.getBoundingClientRect()[edge] - el.getBoundingClientRect().top - at + byReader(el) - scroll;
    return landed || off <= 0 ? off : Math.min(off, roomBelow(el));
  }
  return null;
}

export function payResized(el: HTMLElement, was: Resized): void {
  const off = offPlace(el, was) ?? 0;
  if (Math.abs(off) > 0.5) correct(el, off);
}

export function rowOnScreen(el: HTMLElement, id: string | null, off = 0): HTMLElement | null {
  const row = id === null ? null : el.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
  if (!row) return null;
  const [box, view] = [row.getBoundingClientRect(), el.getBoundingClientRect()];
  return box.bottom - off > view.top && box.top - off < view.bottom ? row : null;
}

export function resizedNow(el: HTMLElement, off = 0, edge: Edge = 'top', held: HTMLElement | null = null): Resized {
  noteCut(el);
  const from = el.getBoundingClientRect().top + off;
  const rows = [...el.querySelectorAll<HTMLElement>('[data-id]')];
  const place = rows.slice(held ? Math.max(0, rows.indexOf(held)) : 0).flatMap((row) => {
    const box = row.getBoundingClientRect();
    return held || box.top >= from ? [{ id: row.dataset.id ?? '', at: box[edge] - from }] : [];
  });
  return { place, scroll: byReader(el), edge, landed: held !== null };
}

export function shiftToStay(was: readonly { id: string }[], now: readonly { id: string }[], from: string | undefined): number | null {
  const at = was.findIndex(({ id }) => id === from);
  if (at < 0) return null;
  const places = new Map(now.map(({ id }, i) => [id, i]));
  for (let i = at; i < was.length; i++) {
    const to = places.get(was[i]!.id);
    if (to !== undefined) return i - to;
  }
  return null;
}

const RESIZED_FRAMES = 6;
const MOST_RESIZED_FRAMES = 30;

export function keepResized(el: HTMLElement, list: HTMLElement, was: Resized, done: () => void, waits: () => boolean = () => false, ends: () => boolean = () => false): () => void {
  let frame = 0;
  let left = RESIZED_FRAMES;
  let most = MOST_RESIZED_FRAMES;
  const space = () => parseFloat(list.style.marginTop) || 0;
  const slip = () => {
    const off = offPlace(el, was);
    return off === null ? 0 : off - liftOf(list);
  };
  const beforePaint = new ResizeObserver(() => {
    beforePaint.disconnect();
    if (ends()) return done();
    const by = slip();
    list.style.transform = Math.abs(by) > 0.5 ? `translateY(${-by}px)` : '';
    frame = requestAnimationFrame(() => {
      noteCut(el);
      list.style.transform = '';
      const off = slip();
      if (ends()) return done();
      if (waits()) {
        left = Math.max(left, 2);
        beforePaint.observe(list);
        return;
      }
      const moved = Math.abs(off) > 0.5 && correct(el, off);
      if (space() !== 0) left = RESIZED_FRAMES;
      else if (moved) left = Math.max(left, 2);
      if (--left > 0 && --most > 0) beforePaint.observe(list);
      else done();
    });
  });
  beforePaint.observe(list);
  return () => {
    beforePaint.disconnect();
    cancelAnimationFrame(frame);
    noteCut(el);
    list.style.transform = '';
  };
}

export type Spot = { id: number; into: number; below: number };

function rowsBelow(rows: HTMLCollection, edge: number): Element[] {
  let [from, to] = [0, rows.length];
  while (from < to) {
    const mid = (from + to) >> 1;
    if (rows[mid]!.getBoundingClientRect().bottom > edge + 1) to = mid;
    else from = mid + 1;
  }
  return [...rows].slice(from);
}

function partShown(row: Element, edge: number): { into: number; below: number } {
  const { top, height } = row.getBoundingClientRect();
  return { into: height > 0 ? Math.max(0, edge - top) / height : 0, below: Math.max(0, top - edge) };
}

export function spotIn(el: HTMLElement): Spot | null {
  const edge = el.getBoundingClientRect().top;
  for (const row of rowsBelow(el.children, edge)) {
    if (!(row instanceof HTMLElement) || !row.dataset.id) continue;
    return { id: Number(row.dataset.id), ...partShown(row, edge) };
  }
  return null;
}

export function showSpot(el: HTMLElement, { id, into, below }: Spot): boolean {
  const row = [...el.children].find((one) => one instanceof HTMLElement && Number(one.dataset.id) >= id);
  if (!(row instanceof HTMLElement)) return false;
  const { top, height } = row.getBoundingClientRect();
  const same = Number(row.dataset.id) === id;
  el.scrollTop += top - el.getBoundingClientRect().top + (same ? into * height - below : 0);
  return true;
}

export type RowSpot = { id: string; into: number; below: number } | 'top' | 'end';

const END_PX = 40;

function bring(el: HTMLElement, row: Element, into: number, below: number): void {
  const { top, height } = row.getBoundingClientRect();
  const off = top - el.getBoundingClientRect().top + into * height - below;
  if (Math.abs(off) > 0.5) el.scrollTop += off;
}

export function rowSpotIn(el: HTMLElement, list: Element): RowSpot {
  if (el.scrollTop <= 0) return 'top';
  if (el.scrollHeight - el.scrollTop - el.clientHeight <= END_PX) return 'end';
  const edge = el.getBoundingClientRect().top;
  const row = rowsBelow(list.children, edge)[0];
  return row ? { id: row.id, ...partShown(row, edge) } : 'end';
}

export function showRowSpot(el: HTMLElement, list: Element, spot: RowSpot): void {
  if (spot === 'top') el.scrollTop = 0;
  else if (spot === 'end') el.scrollTop = el.scrollHeight;
  else {
    const row = [...list.children].find((one) => one.id === spot.id);
    if (row) bring(el, row, spot.into, spot.below);
  }
}

export function keepRowOver(el: HTMLElement, list: Element, grew: boolean): () => void {
  const left = el.scrollHeight - el.scrollTop - el.clientHeight;
  if (!grew && el.scrollTop > 0 && left <= END_PX) return () => void (el.scrollTop = el.scrollHeight - el.clientHeight - left);
  const row = rowsBelow(list.children, el.getBoundingClientRect().top)[0];
  if (el.scrollTop <= 0 || !row) return () => undefined;
  const at = row.getBoundingClientRect().top - el.getBoundingClientRect().top;
  return () => bring(el, row, 0, at);
}

export type LineSpot = { id: string; into: number; below: number };

export function lineSpotIn(el: HTMLElement, list: Element, off = 0): LineSpot | null {
  const edge = el.getBoundingClientRect().top + off;
  for (const item of rowsBelow(list.children, edge)) {
    const row = item.querySelector<HTMLElement>('[data-id]');
    if (row?.dataset.id) return { id: row.dataset.id, ...partShown(row, edge) };
  }
  return null;
}

export function showLineSpot(el: HTMLElement, { id, into, below }: LineSpot): boolean {
  const row = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!row) return false;
  bring(el, row, into, below);
  return true;
}

const HANDS = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
const CALM_FRAMES = 10;
const CALM_MS = 300;
const MOST_FRAMES = 600;

export function holdPlace(el: HTMLElement, list: Element, put: () => void): () => void {
  let frame = 0;
  let frames = 0;
  let calm = 0;
  let moved = performance.now();
  const sized = new ResizeObserver(() => {
    calm = 0;
    moved = performance.now();
    put();
  });
  const letGo = () => {
    sized.disconnect();
    cancelAnimationFrame(frame);
    for (const type of HANDS) window.removeEventListener(type, letGo, { capture: true });
  };
  const look = () => {
    calm += 1;
    frames += 1;
    if (frames >= MOST_FRAMES || (calm >= CALM_FRAMES && performance.now() - moved >= CALM_MS)) letGo();
    else frame = requestAnimationFrame(look);
  };
  put();
  sized.observe(el);
  sized.observe(list);
  for (const type of HANDS) window.addEventListener(type, letGo, { capture: true, passive: true });
  frame = requestAnimationFrame(look);
  return letGo;
}
