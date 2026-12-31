import { readKept, writeKept } from './session-kept.ts';

const KEEP = 50;

export interface Kept<T> {
  get: (place: string) => T | undefined;
  set: (place: string, top: T) => void;
}

export function keptPlaces<T>(name: string): Kept<T> {
  const tops = new Map(readKept<[string, T]>(name).list);
  if (typeof window !== 'undefined') window.addEventListener('pagehide', () => writeKept(name, [...tops]));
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
