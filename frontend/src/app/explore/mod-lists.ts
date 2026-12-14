export const PAGE_SIZE = 30;
export const SEARCH_DELAY_MS = 250;
export const WORD_CAP = 500;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function dayWords(unix: number, now: number): string {
  const at = new Date(unix * 1000);
  const day = `${MONTHS[at.getMonth()]} ${at.getDate()}`;
  return at.getFullYear() === new Date(now).getFullYear() ? day : `${day} ${at.getFullYear()}`;
}

export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil(until - now / 1000));
}

export function clockWords(secs: number): string {
  const s = String(secs % 60).padStart(2, '0');
  const m = Math.floor(secs / 60) % 60;
  const h = Math.floor(secs / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function clockShape(secs: number): string {
  return clockWords(secs).replace(/\d/g, '0');
}

export function listedTwin(items: readonly { normalized: string }[], page: { q_normalized?: string; exact?: boolean } | null, gone: string | null): boolean {
  const twin = page?.q_normalized;
  if (twin === undefined) return false;
  return items.some((w) => w.normalized === twin) || (page?.exact === true && gone !== twin);
}

export function markedParts(text: string, at: readonly [number, number] | undefined): [string, string, string] {
  if (!at) return [text, '', ''];
  const chars = Array.from(text);
  const start = Math.max(0, Math.min(at[0], chars.length));
  const end = Math.max(start, Math.min(at[1], chars.length));
  return [chars.slice(0, start).join(''), chars.slice(start, end).join(''), chars.slice(end).join('')];
}

export function withFirst<T>(list: T[], item: T, key: (t: T) => string): T[] {
  const k = key(item);
  return [item, ...list.filter((t) => key(t) !== k)];
}

export function joined<T>(list: T[], more: T[], key: (t: T) => string): T[] {
  const seen = new Set(list.map(key));
  return [...list, ...more.filter((t) => !seen.has(key(t)))];
}

export interface Shelf<T, P> {
  items: T[];
  last: P;
  next: string | null;
  total: number;
}

export function reshelved<T, P>(shelf: Shelf<T, P>, fn: (list: T[]) => T[], delta?: number): Shelf<T, P> {
  const items = fn(shelf.items);
  return { ...shelf, items, total: Math.max(0, shelf.total + (delta ?? items.length - shelf.items.length)) };
}

export type ListPhase = 'loading' | 'failed' | 'empty' | 'list';

export function listPhase(items: readonly unknown[] | null, failed: boolean): ListPhase {
  if (items === null) return failed ? 'failed' : 'loading';
  return items.length === 0 ? 'empty' : 'list';
}

export function tickets() {
  let at = 0;
  return {
    take: () => ++at,
    drop: () => {
      at += 1;
    },
    live: (ticket: number) => ticket === at
  };
}

export function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}
