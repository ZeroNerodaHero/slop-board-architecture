import { type Composed, isHalfComposed, rowsOf, seenHtml } from '@/infra/about-lines';

export type Place = [line: number, spot: number];

export type Pick = { was: number; now: number; halves: number[]; rows?: number[]; ends?: [was: number, now: number]; stop?: number; start?: Place; from?: Place; to?: Place; at?: Place; word?: Composed; still?: boolean };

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

export const halfShot = (html: string) => shotOf(rowsOf(html).replace(/[ \u200b]+/g, ''));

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
  const rows = left.some((p) => p.rows) ? halfShot(html) : 0;
  const shown = (p: Pick) => (back ? p.was : p.now) === now;
  const ended = (p: Pick) => shown(p) || p.ends?.[back ? 0 : 1] === rows;
  const stops = (p: Pick, stop: number) => p.rows?.[back ? 2 - stop : stop - 1] === rows;
  const top = left.at(-1);
  const stop = top?.stop ?? 0;
  if (top) top.stop = 0;
  if (top && stop === 1 && stops(top, 2)) {
    top.stop = 2;
    return 'half';
  }
  const done = top && stop === 2 && ended(top);
  const at = done ? left.length - 1 : left.findLastIndex((p) => ended(p) || p.halves.includes(now) || stops(p, 1) || stops(p, 2));
  const to = left[at];
  if (to) {
    const first = !done && stops(to, 1);
    const whole = !first && ended(to);
    const passed = left.splice(whole ? at : at + 1).reverse();
    gone.push(...passed);
    if (whole) return { to, passed };
    to.stop = first ? 1 : stops(to, 2) ? 2 : 0;
    return 'half';
  }
  const before = shotOf(old);
  const last = back ? picks.findLast((p) => p.word && p.now === before) : undefined;
  if (!last?.word || !isHalfComposed(seenHtml(old), seenHtml(html), [last.word])) return null;
  last.halves.push(now);
  return 'half';
}
