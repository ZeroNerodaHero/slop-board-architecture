import { type Composed, isHalfComposed, rowsOf, seenHtml } from '@/infra/about-lines';

export type Place = [line: number, spot: number];

export type Pick = { was: number; now: number; halves: number[]; rows?: number[]; start?: Place; from?: Place; to?: Place; at?: Place; word?: Composed; still?: boolean };

export function shotOf(html: string): number {
  const seen = seenHtml(html);
  let [high, low] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < seen.length; i += 1) {
    const sign = seen.charCodeAt(i);
    high = Math.imul(high ^ sign, 2654435761);
    low = Math.imul(low ^ sign, 1597334677);
    high ^= high >>> 15;
    low ^= low >>> 13;
  }
  return (high & 0x1fffff) * 0x100000000 + (low >>> 0);
}

export const rowsShot = (html: string) => shotOf(rowsOf(html));

export function knows(picks: Pick[], ahead: Pick[], html: string): boolean {
  const now = shotOf(html);
  return [...picks, ...ahead].some((p) => p.was === now || p.now === now || p.halves.includes(now));
}

export function oneStep(picks: Pick[], start: number, more: Partial<Pick> = {}) {
  const made = picks.splice(start);
  const [first, last] = [made[0], made.at(-1)];
  if (first && last) picks.push({ ...first, now: last.now, at: last.at, halves: made.flatMap((p) => [...p.halves, p.now]).slice(0, -1), ...more });
}

export function stepTo(picks: Pick[], ahead: Pick[], old: string, html: string, back: boolean): 'half' | { to: Pick; passed: Pick[] } | null {
  const now = shotOf(html);
  const [left, gone] = back ? [picks, ahead] : [ahead, picks];
  const shown = (p: Pick) => (back ? p.was : p.now) === now;
  const rows = left.some((p) => p.rows) ? rowsShot(html) : 0;
  const at = left.findLastIndex((p) => shown(p) || p.halves.includes(now) || p.rows?.includes(rows));
  const to = left[at];
  if (to) {
    const passed = left.splice(shown(to) ? at : at + 1).reverse();
    gone.push(...passed);
    return shown(to) ? { to, passed } : 'half';
  }
  const before = shotOf(old);
  const last = back ? picks.findLast((p) => p.word && p.now === before) : undefined;
  if (!last?.word || !isHalfComposed(seenHtml(old), seenHtml(html), [last.word])) return null;
  last.halves.push(now);
  return 'half';
}
