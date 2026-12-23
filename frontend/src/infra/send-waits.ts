import { nameNow } from '@/infra/failed-lines';
import { clockGap } from '@/infra/server-clock';

export type Writer = { who: string; turn: number };

export interface SendWaits extends Writer {
  group: number;
  role: number;
  timeout: number;
  places: ReadonlyMap<string, number>;
}

export const NO_WAITS: SendWaits = { who: '', turn: 0, group: 0, role: 0, timeout: 0, places: new Map() };

export const CHANNEL_COOLDOWN = 'channel cooldown';
const ROLE_COOLDOWN = 'cooldown';
const TIMED_OUT = 'timed out';
const SAME_END_MS = 1000;

export interface ServerWaits {
  timeout?: number | null;
  role?: number;
  places?: ReadonlyMap<string, number>;
}

export function isWriter({ who, turn }: Writer, me: string | null | undefined): boolean {
  return me === undefined || nameNow(who, turn) === (me ?? '');
}

export function waitIn(waits: SendWaits, place: string, me: string | null | undefined): number {
  return isWriter(waits, me) ? Math.max(waits.group, waits.role, waits.timeout, waits.places.get(place) ?? 0) : 0;
}

export function withWait(waits: SendWaits, { who, turn }: Writer, error: string, place: string, until: number): SendWaits {
  const mine = nameNow(waits.who, waits.turn) === nameNow(who, turn) ? waits : NO_WAITS;
  const next = { ...mine, who, turn };
  if (error === TIMED_OUT) return { ...next, timeout: until };
  if (error === ROLE_COOLDOWN) return { ...next, role: until };
  if (error === CHANNEL_COOLDOWN) return { ...next, places: new Map(mine.places).set(place, until) };
  return { ...next, group: until };
}

function timeoutNow(mine: number, server: number | null | undefined): number {
  if (server === undefined || mine <= Date.now()) return mine;
  if (server === null) return 0;
  const gap = clockGap();
  if (!gap) return 0;
  const end = server * 1000;
  if (mine >= end + gap.least - SAME_END_MS && mine <= end + gap.most + SAME_END_MS) return mine;
  return gap.least <= 0 && gap.most >= 0 ? end : end + (gap.least + gap.most) / 2;
}

function cooledNow(mine: number, seconds: number | undefined): number {
  if (seconds === undefined) return mine;
  return seconds > 0 ? Math.min(mine, Date.now() + seconds * 1000) : 0;
}

export function settledWaits(waits: SendWaits, seen: SendWaits, server: ServerWaits): SendWaits {
  const timeout = waits.timeout === seen.timeout ? timeoutNow(waits.timeout, server.timeout) : waits.timeout;
  const role = waits.role === seen.role ? cooledNow(waits.role, server.role) : waits.role;
  const places = new Map([...waits.places].map(([place, end]) => [place, end === seen.places.get(place) ? cooledNow(end, server.places?.get(place)) : end]));
  const same = timeout === waits.timeout && role === waits.role && [...places].every(([place, end]) => end === waits.places.get(place));
  return same ? waits : { ...waits, timeout, role, places };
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
