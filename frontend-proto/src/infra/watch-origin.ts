import type { MouseEvent } from 'react';
import { type Location, useLocation, useNavigate } from 'react-router-dom';

type Action = 'POP' | 'PUSH' | 'REPLACE';
type Trail = { origin: string; depth: number };
type Watched = { state: { location: Location; historyAction: Action }; subscribe: (fn: (state: { location: Location; historyAction: Action }) => void) => unknown };

const KEY = 'watch-origins';
const KEEP = 50;

function load(): Map<string, Trail> {
  try {
    const raw = sessionStorage.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return new Map(Array.isArray(list) ? (list as [string, Trail][]) : []);
  } catch {
    return new Map();
  }
}

const trails = load();
let last: Location | null = null;

function save(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...trails].slice(-KEEP)));
  } catch {
    return;
  }
}

export function isWatchPath(path: string): boolean {
  return path.startsWith('/watch/');
}

export function boardOfThread(path: string): string | null {
  const parts = path.split('/').filter(Boolean);
  if (parts.length !== 3 || parts[0] !== 'board' || parts[2] === 'archive') return null;
  return parts[1] ?? null;
}

function traced(path: string): boolean {
  return isWatchPath(path) || boardOfThread(path) !== null;
}

export function trailFor(prev: Location | null, next: Location, action: Action, known: (key: string) => Trail | undefined): Trail | null {
  if (!prev || action === 'POP' || !traced(next.pathname)) return null;
  const before = known(prev.key);
  if (action === 'REPLACE') return before ?? null;
  if (traced(prev.pathname) && isWatchPath(prev.pathname) === isWatchPath(next.pathname)) {
    return before ? { origin: before.origin, depth: before.depth + 1 } : null;
  }
  return { origin: prev.pathname + prev.search + prev.hash, depth: 1 };
}

export function noteLocation(next: Location, action: Action): void {
  const trail = trailFor(last, next, action, (key) => trails.get(key));
  last = next;
  if (!trail) return;
  trails.delete(next.key);
  trails.set(next.key, trail);
  save();
}

export function trackWatchOrigins(router: Watched): void {
  noteLocation(router.state.location, 'POP');
  router.subscribe((state) => {
    if (state.location !== last) noteLocation(state.location, state.historyAction);
  });
}

function plainClick(e: MouseEvent<HTMLAnchorElement>): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

function homeOrigin(origin: string): boolean {
  return origin === '/' || origin.startsWith('/?') || origin.startsWith('/#');
}

export function useBackTarget(): { to: string; label: string; onClick?: (e: MouseEvent<HTMLAnchorElement>) => void } {
  const location = useLocation();
  const navigate = useNavigate();
  const thread = boardOfThread(location.pathname);
  const trail = traced(location.pathname) ? trails.get(location.key) : undefined;
  if (trail) {
    return {
      to: trail.origin,
      label: homeOrigin(trail.origin) ? 'home' : 'back',
      onClick: (e) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        void navigate(-trail.depth);
      }
    };
  }
  if (thread) return { to: `/board/${thread}`, label: 'back' };
  return { to: '/', label: 'home' };
}
