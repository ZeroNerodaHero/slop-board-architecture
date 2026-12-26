import { type ComponentType, lazy } from 'react';

import { isChunkLoadError, isOffline, mendPart, ownChunkError } from '@/infra/chunk-reload';
import { marked } from '@/infra/sheet-back';

export type AnyComponent = ComponentType<any>;
export type Load<T> = () => Promise<{ default: T }>;

export const STALE_MS = 1000;
export const BUSY_MIN_MS = 400;
export const BUSY_MAX_MS = 4000;

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function cutOff(err: unknown): Promise<boolean> {
  if (!isChunkLoadError(err)) throw err;
  ownChunkError(err);
  return isOffline(err);
}

export async function loadOnline<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (err) {
    if (await cutOff(err)) return null;
  }
  try {
    return await load();
  } catch (err) {
    if (await cutOff(err)) return null;
    if (await mendPart(err)) return load();
    if (await isOffline(err)) return null;
    throw err;
  }
}

function signal() {
  const heard = new Set<() => void>();
  return {
    tell: () => heard.forEach((run) => run()),
    subscribe: (run: () => void) => {
      heard.add(run);
      return () => void heard.delete(run);
    }
  };
}

const arrivals = signal();
let arrived = 0;
export const subscribeArrivals = arrivals.subscribe;
export const arrivalCount = () => arrived;

function announced<T>(coming: Promise<T>): Promise<T> {
  coming.then(
    () => {
      arrived += 1;
      arrivals.tell();
    },
    () => undefined
  );
  return coming;
}

function makeSource<T>(load: Load<T>) {
  let here: T | null = null;
  let asking: Promise<{ default: T } | null> | null = null;
  const ask = () =>
    (asking ??= loadOnline(load)
      .then((found) => {
        if (found) here = found.default;
        return found;
      })
      .finally(() => {
        asking = null;
      }));
  return { here: () => here, ask };
}

async function showBusy(tried: Promise<unknown>, set: (busy: boolean) => void): Promise<void> {
  set(true);
  await Promise.race([Promise.all([tried, pause(BUSY_MIN_MS)]), pause(BUSY_MAX_MS)]);
  set(false);
}

export interface Part<T> {
  body: () => T;
  here: () => boolean;
  waiting: (mine: number) => boolean;
  stale: () => boolean;
  busy: () => boolean;
  again: () => void;
  fresh: (mine: number) => void;
  subscribe: (run: () => void) => () => void;
  load: () => Promise<unknown>;
}

export function makePart<T extends AnyComponent>(load: Load<T>, waitingOf: (turn: number) => T): Part<T> {
  const { tell, subscribe } = signal();
  const source = makeSource(load);
  let turn = 0;
  let waiting = false;
  let failedAt = 0;
  let busy = false;

  const first = (): T => {
    const mine = ++turn;
    const bring = async () => {
      const found = await source.ask();
      if (!found && mine === turn) {
        waiting = true;
        failedAt = Date.now();
      }
      return found ?? { default: waitingOf(mine) };
    };
    return lazy(() => announced(bring())) as unknown as T;
  };
  let body: T | null = null;

  const show = (next: T) => {
    waiting = false;
    body = next;
    tell();
  };
  const attempt = async () => {
    const mine = turn;
    try {
      const found = await loadOnline(load);
      if (found && mine === turn && waiting) show(found.default);
    } catch (err) {
      if (mine === turn && waiting) show(lazy(() => Promise.reject(err)) as unknown as T);
    }
  };
  return {
    body: () => (body ??= source.here() ?? first()),
    here: () => source.here() !== null,
    waiting: (mine) => waiting && mine === turn,
    stale: () => Date.now() - failedAt > STALE_MS,
    busy: () => busy,
    again: () => {
      if (!waiting || busy) return;
      void showBusy(attempt(), (next) => {
        busy = next;
        tell();
      });
    },
    fresh: (mine) => {
      if (waiting && mine === turn) show(first());
    },
    subscribe,
    load: source.ask
  };
}

interface HeldPage {
  attempt: () => Promise<void>;
  drop: () => void;
}

const pages = signal();
const held = new Set<HeldPage>();
let pagesBusy = false;
let shown = 0;

export const subscribePages = pages.subscribe;
export const pageWaits = () => held.size > 0;
export const pageBusy = () => pagesBusy;
export const pageShown = () => shown > 0;
export function notePageShown(): () => void {
  shown += 1;
  pages.tell();
  return () => {
    shown -= 1;
    pages.tell();
  };
}

export function retryPages(): void {
  if (held.size === 0 || pagesBusy) return;
  void showBusy(Promise.all([...held].map((page) => page.attempt())), (next) => {
    pagesBusy = next;
    pages.tell();
  });
}

export function makePage<T extends AnyComponent>(load: Load<T>): (() => T) & { load: () => Promise<unknown> } {
  const source = makeSource(load);
  const first = (): T => {
    const bring = async () => {
      const found = await source.ask();
      if (found) return found;
      return new Promise<{ default: T }>((done, fail) => {
        const settle = (end: () => void) => {
          if (!held.delete(page)) return;
          end();
          pages.tell();
        };
        const page: HeldPage = {
          attempt: () =>
            loadOnline(load).then(
              (late) => {
                if (late) settle(() => done(late));
              },
              (err: unknown) => settle(() => fail(err))
            ),
          drop: () =>
            settle(() => {
              body = first();
            })
        };
        held.add(page);
        pages.tell();
      });
    };
    return lazy(() => announced(bring())) as unknown as T;
  };
  let body: T | null = null;
  return Object.assign(() => (body ??= source.here() ?? first()), { load: source.ask });
}

interface Place {
  key: string;
}
interface Routed {
  state: { location: Place };
  subscribe: (run: (state: { location: Place }) => void) => unknown;
}

const places = new Map<string, number>();
const placeNow = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

export function trackHeldPages(router: Routed): void {
  let last = router.state.location;
  places.set(last.key, placeNow());
  router.subscribe(({ location }) => {
    if (location.key === last.key) return;
    last = location;
    for (const [key, place] of places) if (place === placeNow()) places.delete(key);
    places.set(location.key, placeNow());
    for (const page of held) page.drop();
  });
}

export function stepsBackTo(key: string): number | null {
  const place = places.get(key);
  if (place === undefined) return null;
  const steps = place - placeNow();
  if (steps < 0) return marked() ? steps - 1 : steps;
  return steps > 0 && !marked() ? steps : null;
}

export const ONLINE_TRIES_MS = [0, 2000, 6000];

export function onBackOnline(again: () => void): () => void {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const stop = () => timers.forEach((timer) => clearTimeout(timer));
  const back = () => {
    stop();
    timers = ONLINE_TRIES_MS.map((ms) => setTimeout(again, ms));
  };
  window.addEventListener('online', back);
  return () => {
    stop();
    window.removeEventListener('online', back);
  };
}
