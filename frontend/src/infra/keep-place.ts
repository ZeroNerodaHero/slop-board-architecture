export type Place = { id: string; top: number }[];

export function placeIn(el: HTMLElement): Place {
  const box = el.getBoundingClientRect();
  const rows = [...el.querySelectorAll<HTMLElement>('[data-id]')].map((row) => ({ id: row.dataset.id ?? '', top: row.getBoundingClientRect().top - box.top }));
  return rows.filter((row) => row.top >= 0 && row.top < box.height);
}

export function backTo(el: HTMLElement, place: Place): void {
  for (const { id, top } of place) {
    const row = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!row) continue;
    const off = row.getBoundingClientRect().top - el.getBoundingClientRect().top - top;
    if (Math.abs(off) > 0.5) el.scrollTop += off;
    return;
  }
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

export type LineSpot = { id: string; into: number; below: number };

export function lineSpotIn(el: HTMLElement, list: Element): LineSpot | null {
  const edge = el.getBoundingClientRect().top;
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

const SHORTEST_THUMBS = [17, 26] as const;
const TRIES = 50;

export function thumbTop(view: number, tall: number, thumb: number): number {
  const over = tall - view;
  return Math.trunc(Math.fround(Math.fround(over * (view - thumb)) / over));
}

export function cutUnseen(el: HTMLElement | null, ids: number[], from: number, opens: (at: number) => boolean): number {
  const rows = [...(el?.querySelectorAll<HTMLElement>('[data-id]') ?? [])];
  if (!el?.clientHeight || rows.length !== ids.length || Number(rows[0]?.dataset.id) !== ids[0]) return from;
  const topOf = (at: number) => rows[at]!.getBoundingClientRect().top;
  const [view, tall, top, end] = [el.clientHeight, el.scrollHeight, topOf(0), rows.at(-1)!.getBoundingClientRect().bottom];
  const sameThumb = (left: number) => SHORTEST_THUMBS.every((thumb) => thumbTop(view, left, thumb) === thumbTop(view, tall, thumb));
  let enough = 0;
  for (let at = from; at > 0 && at > enough - TRIES; at--) {
    const off = topOf(at) - top;
    if (end - top - off < view ** 2 / SHORTEST_THUMBS[0] || !sameThumb(Math.round(tall - off))) continue;
    enough ||= at;
    if (opens(at) && Math.abs(off - Math.round(off)) < 0.01) return at;
  }
  return enough;
}
