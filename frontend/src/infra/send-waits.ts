import { nameNow } from '@/infra/failed-lines';

export type Writer = { who: string; turn: number };

export interface SendWaits extends Writer {
  group: number;
  timeout: number;
  places: ReadonlyMap<string, number>;
}

export const NO_WAITS: SendWaits = { who: '', turn: 0, group: 0, timeout: 0, places: new Map() };

export const CHANNEL_COOLDOWN = 'channel cooldown';
const TIMED_OUT = 'timed out';

export function isWriter({ who, turn }: Writer, me: string | null | undefined): boolean {
  return me === undefined || nameNow(who, turn) === (me ?? '');
}

export function waitIn(waits: SendWaits, place: string, me: string | null | undefined): number {
  return isWriter(waits, me) ? Math.max(waits.group, waits.timeout, waits.places.get(place) ?? 0) : 0;
}

export function withWait(waits: SendWaits, { who, turn }: Writer, error: string, place: string, until: number): SendWaits {
  const mine = nameNow(waits.who, waits.turn) === nameNow(who, turn) ? waits : NO_WAITS;
  const next = { ...mine, who, turn };
  if (error === TIMED_OUT) return { ...next, timeout: until };
  if (error === CHANNEL_COOLDOWN) return { ...next, places: new Map(mine.places).set(place, until) };
  return { ...next, group: until };
}

export function movedWait(waits: SendWaits, from: string, to: string | null): SendWaits {
  const until = waits.places.get(from);
  if (until === undefined && (to === null || !waits.places.has(to))) return waits;
  const places = new Map(waits.places);
  places.delete(from);
  if (to !== null) {
    if (until === undefined) places.delete(to);
    else places.set(to, until);
  }
  return { ...waits, places };
}
