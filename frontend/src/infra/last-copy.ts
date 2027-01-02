import type { QueryKey } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { queryClient } from '@/infra/query-client';
import { learnKeptCovers } from '@/infra/covered-pictures';
import { learnRemoved } from '@/infra/removed-pictures';

const PREFIX = 'last:';
const VERSION = 1;
const OLDEST_MS = 86_400_000;
const CLOCK_SLACK_MS = 60_000;
const SAVE_AFTER_MS = 3000;
const CUTS = [1, 0.7, 0.45, 0.25, 0.1];

export interface Whole<T> {
  data: T;
  at: number;
}

interface CopyOptions<T> {
  name: string;
  most: number;
  now: () => Whole<T> | null;
  slim: (data: T, share: number) => unknown;
  open: (raw: unknown) => T | null;
  from?: (queryKey: QueryKey) => boolean;
}

export interface LastCopy<T> {
  read: () => T | undefined;
  whole: () => Whole<T> | null;
  patch: (change: (data: T) => T | undefined) => void;
  changed: () => void;
  save: () => void;
  drop: () => void;
  subscribe: (run: () => void) => () => void;
}

export type Fields = Record<string, unknown>;

export const isFields = (raw: unknown): raw is Fields => !!raw && typeof raw === 'object' && !Array.isArray(raw);
export const allText = (raw: Fields, ...names: string[]): boolean => names.every((name) => typeof raw[name] === 'string');
export const allNumbers = (raw: Fields, ...names: string[]): boolean => names.every((name) => Number.isFinite(raw[name]));
export const textOrNull = (raw: unknown): boolean => raw === null || raw === undefined || typeof raw === 'string';

export const numberOrNull = (raw: unknown): boolean => raw === null || raw === undefined || Number.isFinite(raw);

export function everyRow<T>(raw: unknown, ok: (row: Fields) => boolean): T[] | null {
  return Array.isArray(raw) && raw.every((row) => isFields(row) && ok(row)) ? (raw as T[]) : null;
}

export function cutText(text: string, most: number): string {
  return text.length <= most ? text : Array.from(text.slice(0, most * 2)).slice(0, most).join('');
}

export function answered<T>(queryKey: QueryKey): Whole<T> | null {
  const state = queryClient.getQueryState<T>(queryKey);
  return state?.data === undefined ? null : { data: state.data, at: state.dataUpdatedAt };
}

const unsaved = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function saveAll() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  for (const save of unsaved) save();
}

function saveSoon() {
  timer ??= setTimeout(() => {
    const idle = (globalThis as { requestIdleCallback?: (run: () => void, options?: { timeout: number }) => void }).requestIdleCallback;
    if (idle) idle(saveAll, { timeout: SAVE_AFTER_MS });
    else saveAll();
  }, SAVE_AFTER_MS);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener?.('pagehide', saveAll);
  document.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveAll();
  });
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

const forgetting: (() => void)[] = [];

export function dropCopies(): boolean {
  let keys: string[] = [];
  try {
    keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter((key) => key.startsWith(PREFIX));
  } catch {}
  keys.forEach(remove);
  if (keys.length > 0) for (const forget of forgetting) forget();
  return keys.length > 0;
}

const HEAD = /^(\d+) (\d+) /;

function timeOf(text: string | null): number {
  const [, version, at] = HEAD.exec(text ?? '') ?? [];
  const time = Number(at);
  const age = Date.now() - time;
  return Number(version) === VERSION && age < OLDEST_MS && age > -CLOCK_SLACK_MS ? time : 0;
}

export function lastCopy<T>({ name, most, now, slim, open, from }: CopyOptions<T>): LastCopy<T> {
  const key = PREFIX + name;
  const listeners = new Set<() => void>();
  let held: Whole<T> | null | undefined;
  let written: T | undefined;
  forgetting.push(() => void (written = undefined));

  function load(): Whole<T> | null {
    const text = stored(key);
    if (text === null) return null;
    const at = timeOf(text);
    try {
      const raw: unknown = at > 0 ? JSON.parse(text.replace(HEAD, '')) : null;
      const data = at > 0 ? open(raw) : null;
      if (data) {
        learnRemoved(text, raw);
        learnKeptCovers(raw, text);
        return { data, at };
      }
    } catch {}
    remove(key);
    return null;
  }

  const copy = () => (held === undefined ? (held = load()) : held);

  function textOf({ data, at }: Whole<T>): string | null {
    for (const share of CUTS) {
      const text = `${VERSION} ${at} ${JSON.stringify(slim(data, share))}`;
      if (text.length <= most) return text;
    }
    return null;
  }

  function save() {
    unsaved.delete(save);
    const whole = now() ?? copy();
    if (!whole || whole.data === written || timeOf(stored(key)) > whole.at) return;
    const text = textOf(whole);
    try {
      if (text === null) remove(key);
      else localStorage.setItem(key, text);
      written = whole.data;
    } catch {
      remove(key);
    }
  }

  function changed() {
    unsaved.add(save);
    saveSoon();
  }

  if (from) {
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'success' && from(event.query.queryKey)) changed();
    });
  }

  return {
    read: () => copy()?.data,
    whole: copy,
    patch(change) {
      const was = copy();
      const data = was && change(was.data);
      if (!data || data === was.data) return;
      held = { ...was, data };
      changed();
      for (const run of listeners) run();
    },
    changed,
    save,
    drop() {
      held = null;
      written = undefined;
      unsaved.delete(save);
      remove(key);
      for (const run of listeners) run();
    },
    subscribe(run) {
      listeners.add(run);
      return () => void listeners.delete(run);
    }
  };
}

export function useLastCopy<T>({ subscribe, read }: LastCopy<T>): T | undefined {
  return useSyncExternalStore(subscribe, read, () => undefined);
}
