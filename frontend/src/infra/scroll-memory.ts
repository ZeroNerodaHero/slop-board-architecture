import { useLayoutEffect } from 'react';
import { type Location, useLocation } from 'react-router-dom';

type Action = 'POP' | 'PUSH' | 'REPLACE';
type Routed = { state: { location: Location; historyAction: Action }; subscribe: (fn: (state: { location: Location; historyAction: Action }) => void) => unknown };

const KEY = 'scroll-tops';
const KEEP = 50;
const TRIES = 60;
const STOP = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

function load(): Map<string, number> {
  try {
    const raw = sessionStorage.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return new Map(Array.isArray(list) ? (list as [string, number][]) : []);
  } catch {
    return new Map();
  }
}

const tops = load();
let last: Location | null = null;
let wanted: { key: string; y: number } | null = null;
let chase = 0;
let quit = () => {};

function save(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...tops].slice(-KEEP)));
  } catch {
    return;
  }
}

export function pageOf(path: string): string {
  return /^\/groups\/[^/]+/.exec(path)?.[0] ?? path;
}

export function topFor(prev: Location | null, next: Location, action: Action, saved: (key: string) => number | undefined): number | null {
  if (next.hash) return null;
  if (!prev) return saved(next.key) ?? null;
  if (action === 'REPLACE' || pageOf(prev.pathname) === pageOf(next.pathname)) return null;
  return action === 'POP' ? (saved(next.key) ?? 0) : 0;
}

function keep(): void {
  if (!last) return;
  tops.delete(last.key);
  tops.set(last.key, window.scrollY);
  save();
}

export function noteScroll(next: Location, action: Action): void {
  if (last && last.key !== next.key) keep();
  const y = topFor(last, next, action, (key) => tops.get(key));
  last = next;
  wanted = y === null ? null : { key: next.key, y };
}

export function landScroll(key: string): void {
  if (wanted?.key !== key) return;
  const { y } = wanted;
  wanted = null;
  quit();
  let tries = TRIES;
  const stop = () => {
    cancelAnimationFrame(chase);
    for (const name of STOP) window.removeEventListener(name, stop, true);
    quit = () => {};
  };
  quit = stop;
  for (const name of STOP) window.addEventListener(name, stop, { capture: true, passive: true });
  const step = () => {
    window.scrollTo({ top: y, behavior: 'instant' });
    if (Math.abs(window.scrollY - y) < 1 || --tries <= 0) stop();
    else chase = requestAnimationFrame(step);
  };
  step();
}

export function trackScroll(router: Routed): void {
  window.history.scrollRestoration = 'manual';
  window.addEventListener('pagehide', keep);
  noteScroll(router.state.location, 'POP');
  router.subscribe((state) => {
    if (state.location !== last) noteScroll(state.location, state.historyAction);
  });
}

export function useScrollMemory(): void {
  const { key } = useLocation();
  useLayoutEffect(() => landScroll(key), [key]);
}
