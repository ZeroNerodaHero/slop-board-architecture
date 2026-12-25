export type When = { day: number; tick: number };
export type Span = { first: number; last: number | null };
export type Order = 'after' | 'before' | 'unsure';
type Heard = { asked: When; answered: When; now: number };
type Gap = { from: When; to: When };
export type Written = { age: number; now?: number; asked: When; answered: When };

const HEARD_MAX = 50;
const CLOSE_MS = 1;
const ASLEEP_MS = 50;
const DRIFT = 2e-4;

let heard: Heard[] = [];

export const rightNow = (): When => ({ day: Date.now(), tick: performance.now() });

export const isAfter = (a: When, b: When) => a.tick > b.tick;

const least = (from: When, to: When) => (to.tick - from.tick) * (1 - DRIFT);

function most(from: When, to: When): number {
  const ran = to.tick - from.tick;
  const day = to.day - from.day;
  return Math.abs(day - ran) > ASLEEP_MS + ran * DRIFT ? Number.POSITIVE_INFINITY : Math.max(ran, day) * (1 + DRIFT);
}

export function hear(asked: When, now: unknown): void {
  if (typeof now === 'number' && Number.isFinite(now)) heard = [...heard, { asked, answered: rightNow(), now }].slice(-HEARD_MAX);
}

const isEmpty = ({ first, last }: Span) => last !== null && first > last + CLOSE_MS;

function spanIn(at: When, all: Heard[]): { first: number; last: number } {
  const first = all.map(({ answered, now }) => (at.tick >= answered.tick ? now + least(answered, at) : now - most(at, answered)));
  const last = all.map(({ asked, now }) => (at.tick >= asked.tick ? now + most(asked, at) : now - least(at, asked)));
  return { first: Math.max(...first), last: Math.min(...last) };
}

export function serverTime(at: When): Span | null {
  if (heard.length === 0) return null;
  const span = spanIn(at, heard);
  if (isEmpty(span)) return null;
  const { first, last } = span;
  return Number.isFinite(first) ? { first: Math.floor(first), last: Number.isFinite(last) ? Math.ceil(last) : null } : null;
}

export function dayNow(at: number, typed: Span | null | undefined): number {
  const now = rightNow();
  const time = serverTime(now);
  if (!typed || typed.last === null || !time) return at;
  if (now.day - (time.first - typed.last) >= at - CLOSE_MS) return at;
  return time.last === null ? Number.NEGATIVE_INFINITY : now.day - (time.last - typed.first);
}

function orderIn(span: Span, written: number): Order {
  if (isEmpty(span)) return 'unsure';
  const { first, last } = span;
  if (first > written + CLOSE_MS) return 'after';
  return last !== null && last < written - CLOSE_MS ? 'before' : 'unsure';
}

export function orderOf(typed: Span | null | undefined, { age, now, asked, answered }: Partial<Written>, day?: number): Order {
  if (!typed || typeof age !== 'number' || typeof now !== 'number') return 'unsure';
  if (typed.first > now + CLOSE_MS) return 'unsure';
  const order = orderIn(typed, now - age);
  if (order !== 'after' || day === undefined || !asked || !answered) return order;
  const byDay = { first: day + now - answered.day, last: day + now - asked.day };
  const wentBack = byDay.last < typed.first - CLOSE_MS;
  return wentBack ? (orderIn(byDay, now - age) === 'after' ? 'after' : 'unsure') : order;
}

function runsOf(at: When, all: Heard[]): Heard[][] {
  const runs: Heard[][] = [];
  for (const one of all) {
    const run = runs.at(-1);
    if (run && !isEmpty(spanIn(at, [...run, one]))) run.push(one);
    else runs.push([one]);
  }
  return runs;
}

function gapOf(at: When, older: Heard[], newer: Heard[]): Gap {
  const last = older.findLast((one) => isEmpty(spanIn(at, [one, ...newer]))) ?? older.at(-1)!;
  return { from: last.asked, to: newer[0]!.answered };
}

function orderAcross(at: When, { from, to }: Gap): Order {
  if (at.tick >= to.tick) return 'after';
  return at.tick <= from.tick ? 'before' : 'unsure';
}

function ordersBy(at: When, run: Heard[], written: number, before?: Gap, after?: Gap): Order[] {
  const isEarlier = (when: When) => written < spanIn(when, run).first - CLOSE_MS;
  const isLater = (when: When) => written > spanIn(when, run).last + CLOSE_MS;
  if ((before && isEarlier(before.from)) || (after && isLater(after.to))) return [];
  if (before && isEarlier(before.to)) return [orderAcross(at, before)];
  if (after && isLater(after.from)) return [orderAcross(at, after)];
  return [orderIn(spanIn(at, run), written)];
}

export function orderNow(at: When, { age, now, asked, answered }: Written): Order {
  if (now === undefined) return orderIn(spanIn(at, [{ asked, answered, now: 0 }]), -age);
  const runs = runsOf(at, [...heard, { asked, answered, now }]);
  const gaps = runs.slice(1).map((run, i) => gapOf(at, runs[i]!, run));
  const writtenIn = age < -CLOSE_MS ? runs.slice(0, -1) : runs;
  const orders = new Set(writtenIn.flatMap((run, i) => ordersBy(at, run, now - age, gaps[i - 1], gaps[i])));
  return orders.size === 1 ? [...orders][0]! : 'unsure';
}
