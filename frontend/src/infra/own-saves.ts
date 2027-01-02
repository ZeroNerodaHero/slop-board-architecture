import type { Pressed } from '@/infra/in-turn';
import { accountAtom, onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { leftOf, leftUnwritten, nameBeside, refusedForSure } from '@/infra/api';
import { Overtaken, surelyNotDone } from '@/infra/press';
import { store } from '@/infra/store';

type End = 'stored' | 'not stored' | 'not known';

interface Out {
  n: number;
  ends: Promise<End>;
  value?: string;
  queued?: boolean;
  cut?: AbortSignal;
  isShown?: () => boolean;
  isHere?: () => boolean;
  lost?: boolean;
  isName?: boolean;
  isLeft?: boolean;
  repeats?: boolean;
}

interface Unanswered {
  value?: string;
  isShown: () => boolean;
}

interface Reading {
  newest: number;
  name: Promise<string | null>;
}

interface Saves {
  stored: number;
  words?: string;
  everStored: Set<string | undefined>;
  arriving?: { value?: string; isShown?: () => boolean };
  landed?: Out;
  out: Set<Out>;
  last: Map<number, Out>;
  mayLand: Map<number, Out>;
  unknown: Set<number>;
  unanswered: Map<number, Unanswered>;
  reading?: Reading;
  readFor: Set<number>;
}

type ReadName = () => Promise<string | undefined>;
type Numbers = { pressed: Pressed; parts?: Record<string, Pressed>; cut?: AbortSignal };

const NOT_OVERTAKEN = new Error('not overtaken');
const saves = new Map<string, Saves>();
onAccountLeft(() => saves.clear());

const keysOf = (at: string[]) => {
  const account = store.get(accountAtom);
  return (field: string) => JSON.stringify([account, ...at, field]);
};

const isLanded = ({ isShown }: Out): boolean => isShown?.() === true;

function noted(key: string, one: Out): Promise<void> {
  const of: Saves = saves.get(key) ?? { stored: 0, everStored: new Set(), out: new Set(), last: new Map(), mayLand: new Map(), unknown: new Set(), unanswered: new Map(), readFor: new Set() };
  saves.set(key, of);
  of.out.add(one);
  if (!one.queued) {
    of.last.set(one.n, one);
    of.mayLand.set(one.n, one);
    of.unknown.delete(one.n);
  }
  return one.ends.then((end) => {
    of.out.delete(one);
    if (end === 'stored') of.everStored.add(one.value);
    if (end === 'stored' && one.n >= of.stored) {
      of.words = one.value;
      of.arriving = { value: one.value, isShown: one.isHere };
    }
    if (end === 'stored' || (end === 'not known' && !one.repeats && one.isShown?.())) of.stored = Math.max(of.stored, one.n);
    else if ((end === 'not known' || (one.lost && one.isName)) && one.isShown) of.unanswered.set(one.n, { value: one.value, isShown: one.isShown });
    if (((end !== 'not known' && !one.lost) || isLanded(one)) && of.mayLand.get(one.n) === one) of.mayLand.delete(one.n);
    if (of.last.get(one.n) === one) {
      of.last.delete(one.n);
      if (end === 'not known' && !one.cut?.aborted) of.unknown.add(one.n);
    }
    const spent = one.isLeft ? Math.max(of.stored, one.n - 1) : of.stored;
    for (const doubts of [of.unknown, of.unanswered, of.mayLand]) for (const n of doubts.keys()) if (n <= spent) doubts.delete(n);
  });
}

export function isRepeat(at: string[], field: string, value: string, n: number): boolean {
  const of = saves.get(keysOf(at)(field));
  const older = [...(of?.mayLand.values() ?? [])].filter((one) => one.n < n);
  const from = of?.everStored.has(value) ? [of.stored] : older.filter((same) => same.value === value).map((same) => same.n);
  return from.some((same) => older.some((other) => other.n > same && other.value !== value));
}

export function ownSave(at: string[], edit: Record<string, string | undefined>, { pressed, parts, cut }: Numbers, left: Promise<string[]>, isShown: (field: string) => boolean): void {
  const keyOf = keysOf(at);
  for (const [field, value] of Object.entries(edit)) {
    const ends = left.then(
      (fields): End => {
        one.isLeft = fields.includes(field);
        return one.isLeft ? 'not stored' : 'stored';
      },
      (err: unknown): End => {
        one.lost = !refusedForSure(err) && !(err instanceof Overtaken);
        one.isLeft = leftUnwritten(err) && (leftOf(err)?.includes(field) ?? true);
        return surelyNotDone(err) || err instanceof Overtaken ? 'not stored' : 'not known';
      }
    );
    const n = parts?.[field]?.n ?? pressed.n;
    const one: Out = { n, ends, value, cut, isName: field === 'name', repeats: value !== undefined && isRepeat(at, field, value, n), isShown: isShown(field) ? undefined : () => isShown(field), isHere: () => isShown(field) };
    void noted(keyOf(field), one);
  }
}

export function ownPress(at: string[], field: string, value: string, { n }: Pressed, ended: Promise<unknown>): Promise<void> {
  return noted(keysOf(at)(field), { n, ends: ended.then(() => 'not stored'), value, queued: true });
}

function readOnce(of: Saves, readName: ReadName): Reading['name'] {
  const newest = Math.max(...of.unanswered.keys());
  if (of.reading?.newest !== newest)
    of.reading = {
      newest,
      name: readName().then(
        (name) => name ?? null,
        () => null
      )
    };
  return of.reading.name;
}

function overtakenIn(at: string[], fields: string[], n: number, queued: boolean, readName?: ReadName): (left: boolean, which?: string[], beside?: string) => Promise<boolean> {
  const keyOf = keysOf(at);
  const same = sameAccount();
  const newerCovers = async (field: string, left: boolean, others?: Promise<unknown>, beside?: string): Promise<void> => {
    const of = saves.get(keyOf(field));
    let isAlone = false;
    let read: string | null | undefined;
    while (of && of.stored <= n) {
      const newer = [...of.out].filter((one) => one.n > n && (queued || !one.queued));
      if (newer.length === 0) {
        if (left && [...of.unknown].some((unknown) => unknown > n)) return;
        const unanswered = [...of.unanswered].filter(([asked]) => asked > n);
        if (unanswered.some(([, { isShown }]) => isShown())) return;
        if (!left || !others || !readName || unanswered.length === 0) throw NOT_OVERTAKEN;
        const own = [...unanswered, ...of.mayLand].flatMap(([asked, { value }]) => (asked > n ? [value] : []));
        if (own.includes(read ?? beside ?? '')) return;
        if (read !== undefined) {
          of.reading = undefined;
          if (read === null) return;
          throw NOT_OVERTAKEN;
        }
        if (!isAlone) {
          await others;
          isAlone = true;
          continue;
        }
        if (!same()) throw NOT_OVERTAKEN;
        of.readFor.add(n);
        read = await readOnce(of, readName).finally(() => of.readFor.delete(n));
        if (!same()) throw NOT_OVERTAKEN;
        continue;
      }
      await Promise.race(newer.map(({ ends }) => ends));
    }
    if (!of) throw NOT_OVERTAKEN;
  };
  return (left, which = fields, beside) => {
    const others = Promise.all(which.filter((field) => field !== 'name').map((field) => newerCovers(field, left)));
    const name = which.includes('name') ? newerCovers('name', left, others, beside) : undefined;
    return Promise.all([others, name]).then(
      () => true,
      () => false
    );
  };
}

export const isReadFor = (at: string[], field: string, n: number): boolean => saves.get(keysOf(at)(field))?.readFor.has(n) === true;

export function mayStillLand(at: string[], field: string, over: string, before = Infinity): boolean {
  return [...(saves.get(keysOf(at)(field))?.mayLand.values() ?? [])].some(({ n, value }) => n < before && value !== over);
}

export function stillWaits(at: string[], field: string, over: string): boolean {
  return [...(saves.get(keysOf(at)(field))?.out ?? [])].some(({ queued, value }) => queued && value !== over);
}

export const mayStillCome = (at: string[], field: string, over: string): boolean => mayStillLand(at, field, over) || stillWaits(at, field, over);

export function isOwnWord(at: string[], field: string, shown: string): boolean {
  const of = saves.get(keysOf(at)(field));
  return of !== undefined && [...(of.arriving ? [of.arriving] : []), ...of.out, ...of.mayLand.values()].some(({ value }) => value === shown);
}

export const isOwnShown = (at: string[], field: string, shown: string): boolean => saves.get(keysOf(at)(field))?.landed?.value === shown;

export function shownAsStored(): void {
  for (const of of saves.values()) {
    of.landed = [...of.mayLand.values()].findLast(isLanded) ?? (of.landed && isLanded(of.landed) ? of.landed : undefined);
    const { mayLand, words, arriving } = of;
    if (!arriving?.isShown?.()) of.arriving = undefined;
    const newer = [...mayLand.values()].filter(({ value, isShown }) => value !== words && isShown?.());
    const first = Math.min(...[...mayLand.values()].filter(({ value }) => newer.some((one) => one.value === value)).map(({ n }) => n));
    for (const [n, one] of mayLand) if (isLanded(one) || (newer.length > 0 && n < first)) mayLand.delete(n);
  }
}

export function forgetDoubt(at: string[], field: string, n: number): void {
  saves.get(keysOf(at)(field))?.unknown.delete(n);
}

export function foundStored(at: string[], field: string, n: number): void {
  const of = saves.get(keysOf(at)(field));
  if (of) of.stored = Math.max(of.stored, n);
}

export function storedSince(at: string[], field: string, n: number): boolean {
  return (saves.get(keysOf(at)(field))?.stored ?? 0) > n;
}

export function unlessCut(cut: AbortSignal, orOvertaken: (err: unknown) => Promise<never>): (err: unknown) => Promise<never> {
  return (err) =>
    new Promise((_, stop) => {
      if (cut.aborted) return stop(err);
      cut.addEventListener('abort', () => stop(err), { once: true });
      orOvertaken(err).catch(stop);
    });
}

export function unlessOvertaken(at: string[], fields: string[], n: number, queued = true, missing: () => string[] = () => fields, readName?: ReadName): (err: unknown) => Promise<never> {
  const isOvertaken = overtakenIn(at, fields, n, queued, readName);
  return async (err) => {
    const left = leftUnwritten(err);
    throw (left || !refusedForSure(err)) && (await isOvertaken(left, left ? leftOf(err) : missing(), nameBeside(err))) ? new Overtaken() : err;
  };
}
