import { meAtom, onAccountLeft, onNobody } from '@/infra/atoms/auth-atoms';
import { lastOut, readKept, writeKept } from '@/infra/session-kept';
import { store } from '@/infra/store';

const KEEP = 50;

export interface Kept<T> {
  get: (place: string) => T | undefined;
  set: (place: string, top: T) => void;
  stays: (place: string, now: () => T | undefined) => () => void;
}

export function keptPlaces<T>(name: string): Kept<T> {
  const { list, left } = readKept<[string, T]>(name);
  const tops = new Map(left ? [] : list);
  let out = lastOut();
  const save = () => writeKept(name, [...tops], out);
  if (left) save();
  if (typeof window !== 'undefined') window.addEventListener('pagehide', save);
  const onScreen = new Map<() => T | undefined, string>();
  const set = (place: string, top: T) => {
    tops.delete(place);
    tops.set(place, top);
    const oldest = tops.keys().next().value;
    if (tops.size > KEEP && oldest !== undefined) tops.delete(oldest);
  };
  onAccountLeft(() => {
    tops.clear();
    for (const [now, place] of onScreen) {
      const top = now();
      if (top !== undefined) set(place, top);
    }
    out = lastOut();
    save();
  });
  let visitor = false;
  onNobody(() => {
    if (typeof store.get(meAtom) === 'string') return;
    visitor ||= out === lastOut();
    if (visitor) out = lastOut();
  });
  return {
    get: (place) => tops.get(place),
    set,
    stays: (place, now) => {
      onScreen.set(now, place);
      return () => void onScreen.delete(now);
    }
  };
}

export const keptTops = (name: string): Kept<number> => keptPlaces<number>(name);
