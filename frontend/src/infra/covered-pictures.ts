import { useSyncExternalStore } from 'react';

const FILE = /^\/api\/(chat-images|chat-videos)\//;
const MARK = /over":\s*"data:image\//;
const MOST_OPEN = 4000;
const ANY = /\/api\/chat-(images|videos)\//;

interface Covered {
  cover: string;
  shown: boolean;
}

export interface CoveredPicture {
  cover: string | null;
  src: string | null;
}

const covered = new Map<string, Covered>();
const open = new Set<string>();
const listeners = new Set<() => void>();
let changes = 0;
let telling = false;

const fileOf = (src: string) => src.split('?')[0] ?? src;
const isFile = (src: unknown): src is string => typeof src === 'string' && FILE.test(src);

function toldOpen(src: string) {
  open.delete(src);
  open.add(src);
  if (open.size > MOST_OPEN) for (const oldest of open) return void open.delete(oldest);
}

function changed() {
  changes++;
  if (telling) return;
  telling = true;
  queueMicrotask(() => {
    telling = false;
    for (const run of listeners) run();
  });
}

function take(srcs: readonly unknown[], cover: unknown, fresh: boolean) {
  const files = srcs.filter(isFile).map(fileOf);
  if (files.length === 0) return;
  if (!fresh && files.some((src) => covered.has(src) || open.has(src))) return;
  if (typeof cover !== 'string' || !cover.startsWith('data:image/')) {
    if (fresh) files.forEach(toldOpen);
    if (files.filter((src) => covered.delete(src)).length > 0) changed();
    return;
  }
  for (const src of files) open.delete(src);
  const known = files.flatMap((src) => covered.get(src) ?? [])[0];
  if (known?.cover === cover && files.every((src) => covered.get(src) === known)) return;
  const one = known ?? { cover, shown: false };
  one.cover = cover;
  for (const src of files) covered.set(src, one);
  changed();
}

function walk(data: unknown, fresh: boolean) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data)) {
    for (const row of data) walk(row, fresh);
    return;
  }
  const row = data as Record<string, unknown>;
  if (row.removed !== true) take([row.src, row.poster], row.cover, fresh);
  if (row.thumbRemoved !== true) take([row.thumb], row.thumbCover, fresh);
  for (const value of Object.values(row)) if (value && typeof value === 'object') walk(value, fresh);
}

export function learnCovered(data: unknown, text?: string) {
  if (text !== undefined && !ANY.test(text)) return;
  walk(data, true);
}

export function learnKeptCovers(data: unknown, text: string) {
  if (MARK.test(text)) walk(data, false);
}

const known = (src: string | null | undefined): Covered | undefined => (src && covered.size > 0 ? covered.get(fileOf(src)) : undefined);

export function coverOf(src: string | null | undefined): string | null {
  return known(src)?.cover ?? null;
}

export function isCovered(src: string | null | undefined): boolean {
  return known(src)?.shown === false;
}

export function uncoveredSrc<T extends string | null>(src: T): T {
  return src && known(src)?.shown ? (`${fileOf(src)}?show=1` as T) : src;
}

export function uncover(src: string | null | undefined) {
  const one = known(src);
  if (!one || one.shown) return;
  one.shown = true;
  changed();
}

export function coverAgain() {
  let any = false;
  for (const one of covered.values()) {
    any ||= one.shown;
    one.shown = false;
  }
  if (any) changed();
}

function subscribe(run: () => void) {
  listeners.add(run);
  return () => void listeners.delete(run);
}

const count = () => changes;

export function useCoveredPictures(): number {
  return useSyncExternalStore(subscribe, count, count);
}

export function useCovered(src: string | null): CoveredPicture {
  const now = () => (isCovered(src) ? coverOf(src) : null);
  const shownNow = () => uncoveredSrc(src);
  const cover = useSyncExternalStore(subscribe, now, now);
  const shown = useSyncExternalStore(subscribe, shownNow, shownNow);
  return cover === null ? { cover, src: shown } : { cover, src: null };
}
