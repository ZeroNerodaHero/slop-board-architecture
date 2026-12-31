import type { Pressed } from '@/infra/in-turn';
import { accountAtom } from '@/infra/atoms/auth-atoms';
import { leftOf, leftUnwritten, refusedForSure } from '@/infra/api';
import { Overtaken } from '@/infra/press';
import { store } from '@/infra/store';

interface Out {
  n: number;
  stored: Promise<boolean>;
  queued?: boolean;
}

interface Saves {
  stored: number;
  out: Set<Out>;
}

type Numbers = { pressed: Pressed; parts?: Record<string, Pressed> };

const NOT_OVERTAKEN = new Error('not overtaken');
const saves = new Map<string, Saves>();

const keysOf = (at: string[]) => {
  const account = store.get(accountAtom);
  return (field: string) => JSON.stringify([account, ...at, field]);
};

function noted(key: string, one: Out): void {
  const of = saves.get(key) ?? { stored: 0, out: new Set() };
  saves.set(key, of);
  of.out.add(one);
  void one.stored.then((stored) => {
    if (stored) of.stored = Math.max(of.stored, one.n);
    of.out.delete(one);
  });
}

export function ownSave(at: string[], fields: string[], { pressed, parts }: Numbers, left: Promise<string[]>): void {
  const keyOf = keysOf(at);
  for (const field of fields) {
    const stored = left.then(
      (fields) => !fields.includes(field),
      () => false
    );
    noted(keyOf(field), { n: parts?.[field]?.n ?? pressed.n, stored });
  }
}

export function ownPress(at: string[], field: string, { n }: Pressed, ended: Promise<unknown>): void {
  noted(keysOf(at)(field), { n, stored: ended.then(() => false), queued: true });
}

function overtakenIn(at: string[], fields: string[], n: number, queued: boolean): (which?: string[]) => Promise<boolean> {
  const keyOf = keysOf(at);
  const newerStored = async (field: string): Promise<void> => {
    const of = saves.get(keyOf(field));
    while (of && of.stored <= n) {
      const newer = [...of.out].filter((one) => one.n > n && (queued || !one.queued));
      if (newer.length === 0) throw NOT_OVERTAKEN;
      await Promise.race(newer.map(({ stored }) => stored));
    }
    if (!of) throw NOT_OVERTAKEN;
  };
  return (which = fields) =>
    Promise.all(which.map(newerStored)).then(
      () => true,
      () => false
    );
}

export function unlessOvertaken(at: string[], fields: string[], n: number, queued = true): (err: unknown) => Promise<never> {
  const isOvertaken = overtakenIn(at, fields, n, queued);
  return async (err) => {
    throw (leftUnwritten(err) || !refusedForSure(err)) && (await isOvertaken(leftOf(err))) ? new Overtaken() : err;
  };
}
