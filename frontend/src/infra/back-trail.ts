import type { MouseEvent } from 'react';
import { type Location, useLocation, useNavigate } from 'react-router-dom';

import { openedOnSheet } from './sheet-back.ts';

type Action = 'POP' | 'PUSH' | 'REPLACE';
type Trail = { origin: string; depth: number };
type Watched = { state: { location: Location; historyAction: Action }; subscribe: (fn: (state: { location: Location; historyAction: Action }) => void) => unknown };

const KEY = 'back-trails';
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
const walked = new Set<string>();
let last: Location | null = null;

function save(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...trails].slice(-KEEP)));
  } catch {
    return;
  }
}

export function boardOfThread(path: string): string | null {
  const parts = path.split('/').filter(Boolean);
  if (parts.length !== 3 || parts[0] !== 'board' || parts[2] === 'archive') return null;
  return parts[1] ?? null;
}

function isProfile(path: string): boolean {
  return path.startsWith('/profile/');
}

export function trailFor(prev: Location | null, next: Location, action: Action, known: (key: string) => Trail | undefined, onSheet = false): Trail | null {
  if (!prev || action === 'POP' || (boardOfThread(next.pathname) === null && !isProfile(next.pathname))) return null;
  const before = known(prev.key);
  if (action === 'REPLACE') return before ?? null;
  if (boardOfThread(prev.pathname) !== null && !isProfile(next.pathname)) return before ? { origin: before.origin, depth: before.depth + (onSheet ? 2 : 1) } : null;
  return { origin: prev.pathname + prev.search + prev.hash, depth: 1 };
}

export function boardOfPage(path: string): string | null {
  const parts = path.split('/').filter(Boolean);
  if (parts[0] !== 'board' || !parts[1]) return null;
  return parts.length === 2 || (parts.length === 3 && parts[2] === 'archive') ? parts[1] : null;
}

export function boardTrailFor(prev: Location | null, next: Location, action: Action, known: (key: string) => Trail | undefined): Trail | null {
  const board = boardOfPage(next.pathname);
  if (!prev || action === 'POP' || board === null) return null;
  if (action === 'REPLACE') {
    const before = known(prev.key);
    return !before || (prev.pathname !== next.pathname && leadsToBoard(before.origin, board)) ? null : before;
  }
  return { origin: prev.pathname + prev.search + prev.hash, depth: 1 };
}

function noteLocation(next: Location, action: Action): void {
  const known = (key: string) => trails.get(key);
  const trail = trailFor(last, next, action, known, openedOnSheet()) ?? boardTrailFor(last, next, action, known);
  last = next;
  if (!trail) return;
  trails.delete(next.key);
  trails.set(next.key, trail);
  walked.add(next.key);
  save();
}

export function trackBackTrails(router: Watched): void {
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
  const trail = thread !== null ? trails.get(location.key) : undefined;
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

export interface PhoneBack {
  to: string;
  label: string;
  replace?: boolean;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

const PHONE_BOARDS = '/?view=boards';

export function phoneBackLabel(origin: string): string {
  if (homeOrigin(origin)) return /[?&]view=(boards|groups|profile)\b/.exec(origin)?.[1] ?? 'bulletin';
  const path = origin.split(/[?#]/)[0] ?? '';
  if (path === '/board') return 'boards';
  if (boardOfThread(path) !== null) return 'thread';
  const [head, name] = path.split('/').filter(Boolean);
  if (head === 'profile' && name) return decodeURIComponent(name);
  if (head === 'groups') return name ? 'group' : 'groups';
  if (head === 'news' || head === 'people') return head;
  const board = boardOfPage(path);
  return board === null ? 'back' : path.endsWith('/archive') ? 'archive' : `/${board}/`;
}

export function leadsToBoard(origin: string, board: string): boolean {
  return boardOfPage(origin.split(/[?#]/)[0] ?? '') === board;
}

export function usePhoneBack(): PhoneBack {
  const location = useLocation();
  const navigate = useNavigate();
  const thread = boardOfThread(location.pathname);
  const board = boardOfPage(location.pathname);
  const kept = trails.get(location.key);
  const trail = kept && (walked.has(location.key) || (thread !== null && leadsToBoard(kept.origin, thread))) ? kept : undefined;
  if (trail && thread !== null && !leadsToBoard(trail.origin, thread)) {
    const to = `/board/${thread}`;
    return { to, label: phoneBackLabel(to), replace: true };
  }
  if (trail) {
    return {
      to: trail.origin,
      label: phoneBackLabel(trail.origin),
      onClick: (e) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        void navigate(-trail.depth);
      }
    };
  }
  const archive = board !== null && location.pathname.replace(/\/$/, '').endsWith('/archive');
  const to = thread !== null ? `/board/${thread}` : archive ? `/board/${board}` : isProfile(location.pathname) ? '/' : PHONE_BOARDS;
  return { to, label: phoneBackLabel(to), replace: thread !== null || archive };
}
