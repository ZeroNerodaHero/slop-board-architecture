import { useSyncExternalStore } from 'react';

import { forgetPicture } from '@/infra/kept-pictures';
import { forgetLoaded } from '@/infra/media-cache';

const FILE = /^\/api\/(chat-images|chat-videos|board-files)\//;
const MARK = /emoved":\s*true/;

const removed = new Set<string>();
const listeners = new Set<() => void>();

const fileOf = (src: string) => src.split('?')[0] ?? src;

export function takeRemoved(srcs: readonly unknown[]) {
  const fresh = srcs.filter((src): src is string => typeof src === 'string' && FILE.test(src)).map(fileOf).filter((src) => !removed.has(src));
  if (fresh.length === 0) return;
  for (const src of fresh) {
    removed.add(src);
    forgetPicture(src);
    for (const query of ['', '?show=1', '?thumb=160', '?thumb=320', '?thumb=816']) forgetLoaded(src + query);
  }
  queueMicrotask(() => {
    for (const run of listeners) run();
  });
}

function marked(data: unknown): unknown[] {
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data)) return data.flatMap(marked);
  const row = data as Record<string, unknown>;
  const own = [...(row.removed === true ? [row.src, row.poster] : []), ...(row.thumbRemoved === true ? [row.thumb] : [])];
  return [...own, ...Object.values(row).flatMap(marked)];
}

export function learnRemoved(text: string, data: unknown) {
  if (MARK.test(text)) takeRemoved(marked(data));
}

export function isRemoved(src: string | null | undefined): boolean {
  return !!src && removed.size > 0 && removed.has(fileOf(src));
}

function subscribe(run: () => void) {
  listeners.add(run);
  return () => void listeners.delete(run);
}

export function useRemoved(src: string | null | undefined): boolean {
  const now = () => isRemoved(src);
  return useSyncExternalStore(subscribe, now, now);
}

const count = () => removed.size;

export function useRemovedPictures(): number {
  return useSyncExternalStore(subscribe, count, count);
}
