export const WINDOW_LINES = 200;
export const MOST_LINES = 300;
export const HAND_LINES = 600;
export const LEFT_LINES = 50;
export const NEAR_LINES = 50;

export interface Seen {
  first: string;
  last: string;
}

function firstWhere(rows: Element[], hit: (row: Element) => boolean): number {
  let [from, to] = [0, rows.length];
  while (from < to) {
    const mid = (from + to) >> 1;
    if (hit(rows[mid]!)) to = mid;
    else from = mid + 1;
  }
  return from;
}

export function seenRows(el: HTMLElement | null): Seen | null {
  if (!el?.clientHeight) return null;
  const rows = [...el.querySelectorAll<HTMLElement>('[data-id]')].filter((row) => row.offsetHeight > 0);
  if (rows.length === 0) return null;
  const { top, bottom } = el.getBoundingClientRect();
  const first = Math.min(rows.length - 1, firstWhere(rows, (row) => row.getBoundingClientRect().bottom > top));
  const last = Math.max(first, firstWhere(rows, (row) => row.getBoundingClientRect().top >= bottom) - 1);
  return { first: rows[first]!.dataset.id ?? '', last: rows[last]!.dataset.id ?? '' };
}

type Held = readonly { id: string | number }[];

const placeOf = (lines: Held, id: string | undefined): number => (id === undefined ? -1 : lines.findIndex((line) => String(line.id) === id));

export function olderToDrop(lines: Held, seen: Seen | null): number {
  const first = placeOf(lines, seen?.first);
  const free = first < 0 ? lines.length : first - NEAR_LINES;
  return Math.max(0, Math.min(lines.length - WINDOW_LINES, free));
}

export function linesToKeep(lines: Held, seen: Seen | null): number {
  const last = placeOf(lines, seen?.last);
  return Math.min(lines.length, Math.max(WINDOW_LINES, last + 1 + NEAR_LINES));
}
