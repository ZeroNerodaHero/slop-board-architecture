import { readKept, writeKept } from './session-kept.ts';

const KEEP = 50;

export function keptTops(name: string): { get: (place: string) => number | undefined; set: (place: string, top: number) => void } {
  const tops = new Map(readKept<[string, number]>(name).list);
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
