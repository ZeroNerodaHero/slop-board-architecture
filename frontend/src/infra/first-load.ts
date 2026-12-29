import { hashKey, notifyManager, type Query, type QueryKey } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

import { ApiError, quietly, type RequestOptions } from '@/infra/api';
import { type AskAgain, askAgain } from '@/infra/ask-again';
import { askAfresh, Stay } from '@/infra/ask-beside';
import { onViewerChange } from '@/infra/atoms/auth-atoms';
import { onEvents } from '@/infra/events';
import { queryClient } from '@/infra/query-client';

type Round = { asks: AskAgain; broken: Set<Query>; running: boolean; linkReturned: boolean };

const cache = queryClient.getQueryCache();
const rounds = new Map<string, Round>();
const held = new Map<string, unknown>();
const quiet = new Set<string>();
const stays = new Map<string, Stay>();
const listeners = new Set<() => void>();
let version = 0;

export const comesBack = (together?: string) => ({ comesBack: true, together });

export const refreshComesBack = () => ({ ...comesBack(), refresh: true });

export const worthAsking = (err: unknown): boolean => !(err instanceof ApiError) || err.status >= 500;

export function stillRead(queryKey: QueryKey): boolean {
  const query = cache.get(hashKey(queryKey));
  if (query?.isActive()) return true;
  void query?.cancel({ revert: true });
  return false;
}

export function keepStay(queryKey: QueryKey, stay: Stay) {
  stays.set(hashKey(queryKey), stay);
}

export function loadOptions(queryKey: QueryKey): RequestOptions {
  const hash = hashKey(queryKey);
  stays.get(hash)?.end();
  stays.delete(hash);
  if (quiet.has(hash)) return quietly(true);
  const stay = new Stay(() => stillRead(queryKey));
  keepStay(queryKey, stay);
  return { beside: stay };
}

function nobodyReads(query: Query) {
  const stay = stays.get(query.queryHash);
  if (stay?.late && !stay.here()) stay.end();
}

function dropStay(query: Query) {
  stays.get(query.queryHash)?.end();
  stays.delete(query.queryHash);
}

onViewerChange(() => queueMicrotask(askAfresh));

export const heldFailure = (queryKey: QueryKey): unknown => held.get(hashKey(queryKey)) ?? null;

export const quietAgain = (queryKey: QueryKey): RequestOptions => quietly(held.has(hashKey(queryKey)));

function nameOf(query: Query): string | null {
  if (!query.meta?.comesBack) return null;
  return typeof query.meta.together === 'string' ? query.meta.together : query.queryHash;
}

const loaded = (query: Query): boolean => query.state.data !== undefined && !query.meta?.refresh;

function hold(hash: string, err: unknown) {
  if (err === null ? !held.delete(hash) : held.get(hash) === err) return;
  if (err !== null) held.set(hash, err);
  version += 1;
  notifyManager.schedule(() => listeners.forEach((tell) => tell()));
}

function askRound(name: string) {
  const ready = [...(rounds.get(name)?.broken ?? [])].filter((query) => query.isActive() && query.state.fetchStatus === 'idle');
  for (const query of ready) {
    const { options, queryHash } = query;
    quiet.add(queryHash);
    query
      .fetch({ ...options, retry: false })
      .catch(() => undefined)
      .finally(() => quiet.delete(queryHash));
    query.setOptions(options);
  }
}

function roundFor(name: string): Round {
  const known = rounds.get(name);
  if (known) return known;
  const wanted = () => [...round.broken].some((query) => query.isActive());
  const round: Round = { asks: askAgain(() => askRound(name), wanted), broken: new Set(), running: true, linkReturned: false };
  rounds.set(name, round);
  return round;
}

function settle(name: string, round: Round) {
  const [last] = [...round.broken].slice(-1);
  if (!last) {
    round.asks.stop();
    rounds.delete(name);
    return;
  }
  if (!round.running || [...round.broken].some((query) => query.state.fetchStatus !== 'idle')) return;
  round.running = false;
  round.asks.missed(held.get(last.queryHash));
  if (round.linkReturned) round.asks.returned();
}

function forget(name: string, query: Query) {
  hold(query.queryHash, null);
  const round = rounds.get(name);
  if (round?.broken.delete(query)) settle(name, round);
}

function failed(name: string, query: Query) {
  const { error } = query.state;
  if (!worthAsking(error) || !query.isActive()) return forget(name, query);
  hold(query.queryHash, error);
  const round = roundFor(name);
  round.broken.add(query);
  settle(name, round);
}

function started(name: string, query: Query) {
  const round = rounds.get(name);
  if (!round?.broken.has(query)) return;
  round.running = true;
  round.linkReturned = false;
  round.asks.asking();
}

cache.subscribe((event) => {
  const { query } = event;
  if (event.type === 'removed') dropStay(query);
  else if (event.type === 'observerRemoved') {
    queueMicrotask(() => {
      if (query.getObserversCount() === 0) nobodyReads(query);
    });
  }
  const name = nameOf(query);
  if (name === null) return;
  if (event.type === 'updated') {
    if (loaded(query) || (event.action.type === 'success' && !event.action.manual)) forget(name, query);
    else if (event.action.type === 'fetch') started(name, query);
    else if (event.action.type === 'error') failed(name, query);
  } else if (event.type === 'removed') forget(name, query);
  else if (event.type === 'observerRemoved') {
    queueMicrotask(() => {
      if (query.getObserversCount() === 0) forget(name, query);
    });
  } else if (event.type === 'observerAdded') {
    queueMicrotask(() => {
      if (query.state.status === 'error' && query.state.data === undefined && query.state.fetchStatus === 'idle' && !held.has(query.queryHash)) failed(name, query);
    });
  }
});

onEvents((event) => {
  if (event.type !== 'link' || event.phase !== 'open') return;
  for (const round of rounds.values()) {
    round.linkReturned = true;
    round.asks.returned();
  }
});

export async function askNow(queryKey: QueryKey, refetch: () => Promise<unknown>): Promise<void> {
  const query = cache.find({ queryKey, exact: true });
  const name = query && nameOf(query);
  if (query && name) {
    const waits = held.has(query.queryHash);
    if (!waits && query.state.status !== 'error') return;
    forget(name, query);
    if (waits && query.state.fetchStatus !== 'idle') {
      quiet.delete(query.queryHash);
      await query.cancel({ revert: true });
      if (!query.isActive()) return;
    }
  }
  await refetch();
}

function subscribe(tell: () => void) {
  listeners.add(tell);
  return () => listeners.delete(tell);
}

export const useHeldFailures = (): number => useSyncExternalStore(subscribe, () => version, () => 0);

export function useFirstLoad(queryKey: QueryKey, refetch: () => Promise<unknown>): { failure: unknown; retry: () => Promise<void> } {
  const hash = hashKey(queryKey);
  const failure = useSyncExternalStore(
    subscribe,
    () => held.get(hash) ?? null,
    () => null
  );
  const retry = useCallback(() => askNow(queryKey, refetch), [hash, refetch]);
  return { failure, retry };
}
