import type { Pressed } from '@/infra/in-turn';
import { accountAtom } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';

interface Saves {
  stored: number;
  out: Set<{ n: number; stored: Promise<boolean> }>;
}

type Numbers = { pressed: Pressed; parts?: Record<string, Pressed> };

const saves = new Map<string, Saves>();

const keysOf = (at: string[]) => {
  const account = store.get(accountAtom);
  return (field: string) => JSON.stringify([account, ...at, field]);
};

export function ownSave(at: string[], fields: string[], { pressed, parts }: Numbers, left: Promise<string[]>): void {
  const keyOf = keysOf(at);
  for (const field of fields) {
    const n = parts?.[field]?.n ?? pressed.n;
    const of = saves.get(keyOf(field)) ?? { stored: 0, out: new Set() };
    saves.set(keyOf(field), of);
    const one = {
      n,
      stored: left.then(
        (fields) => !fields.includes(field),
        () => false
      )
    };
    of.out.add(one);
    void one.stored.then((stored) => {
      if (stored) of.stored = Math.max(of.stored, n);
      of.out.delete(one);
    });
  }
}

export function overtakenIn(at: string[], fields: string[], n: number): (which?: string[]) => Promise<boolean> {
  const keyOf = keysOf(at);
  const newerStored = async (field: string): Promise<boolean> => {
    const of = saves.get(keyOf(field));
    while (of && of.stored <= n) {
      const newer = [...of.out].filter((one) => one.n > n);
      if (newer.length === 0) return false;
      await Promise.race(newer.map(({ stored }) => stored));
    }
    return of !== undefined;
  };
  return async (which = fields) => (await Promise.all(which.map(newerStored))).every(Boolean);
}
