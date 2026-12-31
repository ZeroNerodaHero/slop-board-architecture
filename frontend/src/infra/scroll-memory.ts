import { useLayoutEffect } from 'react';
import { type Location, useLocation } from 'react-router-dom';

import { pageTop, pinNewPage } from '@/infra/keyboard';

type Action = 'POP' | 'PUSH' | 'REPLACE';
type Routed = { state: { location: Location; historyAction: Action }; subscribe: (fn: (state: { location: Location; historyAction: Action }) => void) => unknown };
export type Landing = number | 'mark';

const KEY = 'scroll-tops';
const KEEP = 50;
const TRIES = 60;
const SETTLE_TRIES = 240;
const WAIT_TRIES = 1800;
const WAIT_MS = 30_000;
const STEADY = 10;
const STOP = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
const LANDING = 'data-landing';
const LANDED = 'room';
const NAMED_NEWS = /^\/news\/[^/]/;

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
let wanted: { key: string; to: Landing; first: boolean } | null = null;
let chase = 0;
let unread: string | null = null;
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

export function freshTop(path: string): Landing {
  if (pageOf(path).startsWith('/groups/')) return 'mark';
  if (/^\/board\/[^/]+\/?$/.test(path) || /^\/board\/[^/]+\/archive\/?$/.test(path)) return 'mark';
  return 0;
}

export function topFor(prev: Location | null, next: Location, action: Action, saved: (key: string) => number | undefined): Landing | null {
  if (next.hash || NAMED_NEWS.test(next.pathname) || (action === 'PUSH' && (next.state as { spot?: unknown } | null)?.spot)) return null;
  if (prev && (action === 'REPLACE' || pageOf(prev.pathname) === pageOf(next.pathname))) return null;
  if (!prev) return freshTop(next.pathname) === 'mark' ? 'mark' : (saved(next.key) ?? 0);
  if (action === 'POP') return saved(next.key) ?? freshTop(next.pathname);
  return freshTop(next.pathname);
}

export function markTop(): { y: number; final: boolean } | null {
  const mark = document.querySelector<HTMLElement>('[' + LANDING + ']');
  if (!mark) return null;
  const root = getComputedStyle(document.documentElement);
  const under = (parseFloat(root.scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(mark).scrollMarginTop) || 0);
  const room = document.documentElement.scrollHeight - window.innerHeight;
  const y = Math.max(0, Math.min(room, Math.round(mark.getBoundingClientRect().top + window.scrollY - under)));
  return { y, final: mark.getAttribute(LANDING) === LANDED };
}

export const keptTop = (key: string): number | undefined => (key === 'default' ? undefined : tops.get(key));

export function keepsNoTop(key: string | null): void {
  unread = key;
}

function keep(): void {
  if (!last || last.key === unread) return;
  tops.delete(last.key);
  tops.set(last.key, pageTop());
  save();
}

export function noteScroll(next: Location, action: Action): void {
  if (last?.key === next.key) {
    last = next;
    return;
  }
  keep();
  const to = topFor(last, next, action, (key) => tops.get(key));
  const first = last === null;
  last = next;
  wanted = to === null ? null : { key: next.key, to, first };
}

export function landScroll(key: string, find: () => { y: number; final: boolean } | null = markTop): void {
  if (wanted?.key !== key) return;
  const { to, first } = wanted;
  wanted = null;
  quit();
  pinNewPage();
  let tries = to === 'mark' ? SETTLE_TRIES : TRIES;
  let waits = to === 'mark' ? WAIT_TRIES : 0;
  let steady = 0;
  let marks: MutationObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    cancelAnimationFrame(chase);
    marks?.disconnect();
    clearTimeout(timer);
    for (const name of STOP) window.removeEventListener(name, stop, true);
    quit = () => {};
  };
  quit = stop;
  for (const name of STOP) window.addEventListener(name, stop, { capture: true, passive: true });
  const step = () => {
    const spot = to === 'mark' ? find() : { y: to, final: true };
    if (spot) {
      if (Math.abs(window.scrollY - spot.y) >= 1) window.scrollTo({ top: spot.y, behavior: 'instant' });
      const there = Math.abs(window.scrollY - spot.y) < 1;
      steady = there && spot.final ? steady + 1 : 0;
      if (to !== 'mark' && there) return stop();
      if (steady >= STEADY) return stop();
      if (--tries <= 0) return stop();
    } else if (typeof MutationObserver === 'function') {
      marks = new MutationObserver(() => {
        if (!find()) return;
        marks?.disconnect();
        clearTimeout(timer);
        chase = requestAnimationFrame(step);
      });
      marks.observe(document, { childList: true, subtree: true, attributeFilter: [LANDING] });
      timer = setTimeout(stop, WAIT_MS);
      return;
    } else if (--waits <= 0) return stop();
    chase = requestAnimationFrame(step);
  };
  if (first) chase = requestAnimationFrame(step);
  else step();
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
