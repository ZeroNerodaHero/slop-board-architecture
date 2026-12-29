import { countPoints, pairStart } from './whole-signs.ts';

export type Cap = (text: string, max: number) => string;

export interface Added {
  from: number;
  to: number;
  cut: string;
}

function addedSpan(was: string, now: string, at: readonly [number, number] | null): [number, number] {
  if (at) {
    const [before, after] = [was.slice(0, at[0]), was.slice(at[1])];
    if (now.length >= before.length + after.length && now.startsWith(before) && now.endsWith(after)) return [before.length, now.length - after.length];
  }
  const most = Math.min(was.length, now.length);
  let from = 0;
  while (from < most && was[from] === now[from]) from += 1;
  from = pairStart(now, from);
  let same = 0;
  while (same < most - from && was[was.length - 1 - same] === now[now.length - 1 - same]) same += 1;
  const to = now.length - same;
  return [from, pairStart(now, to) === to ? to : to + 1];
}

export function fitAdded(was: string, now: string, at: readonly [number, number] | null, max: number, cap: Cap): Added {
  const [from, to] = addedSpan(was, now, at);
  return { from, to, cut: cap(now.slice(from, to), max - countPoints(now.slice(0, from)) - countPoints(now.slice(to))) };
}
