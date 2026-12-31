import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { lastOut, readKept, writeKept } from '@/infra/session-kept';

const KEEP = 50;

export interface Kept<T> {
  get: (place: string) => T | undefined;
  set: (place: string, top: T) => void;
}

export function keptPlaces<T>(name: string): Kept<T> {
  const { list, left } = readKept<[string, T]>(name);
  const tops = new Map(left ? [] : list);
  let out = lastOut();
  const save = () => writeKept(name, [...tops], out);
  if (left) save();
  if (typeof window !== 'undefined') window.addEventListener('pagehide', save);
  onAccountLeft(() => {
    tops.clear();
    out = lastOut();
    save();
  });
  return {
    get: (place) => tops.get(place),
    set: (place, top) => {
      tops.delete(place);
      tops.set(place, top);
      const oldest = tops.keys().next().value;
      if (tops.size > KEEP && oldest !== undefined) tops.delete(oldest);
    }
  };
}

export const keptTops = (name: string): Kept<number> => keptPlaces<number>(name);
