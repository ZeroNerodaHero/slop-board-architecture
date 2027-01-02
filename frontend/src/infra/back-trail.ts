import type { MouseEvent } from 'react';
import { type Location, useLocation, useNavigate } from 'react-router-dom';

import { readKept, writeKept } from './session-kept.ts';
import { openedOnSheet } from './sheet-back.ts';

type Action = 'POP' | 'PUSH' | 'REPLACE';
type Trail = { origin: string; depth: number; left?: boolean };
type Watched = { state: { location: Location; historyAction: Action }; subscribe: (fn: (state: { location: Location; historyAction: Action }) => void) => unknown };

const KEY = 'back-trails';
const KEEP = 50;

function load(): Map<string, Trail> {
  const { list, left } = readKept<[string, Trail]>(KEY);
  return new Map(left ? list.map(([key, trail]) => [key, { ...trail, left }]) : list);
}

const trails = load();
const walked = new Set<string>();
let last: Location | null = null;

function save(): void {
  writeKept(KEY, [...trails].slice(-KEEP));
}

export function leaveTrails(): void {
  for (const [key, trail] of trails) trails.set(key, { ...trail, left: true });
  save();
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
  if (isProfile(next.pathname) && next.pathname === prev.pathname) return before ? { ...before, depth: before.depth + (onSheet ? 2 : 1) } : null;
  if (boardOfThread(prev.pathname) !== null && !isProfile(next.pathname)) return before ? { ...before, depth: before.depth + (onSheet ? 2 : 1) } : null;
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

export function groupOfPage(path: string): string | null {
  const parts = path.split('/').filter(Boolean);
  return parts[0] === 'groups' ? (parts[1] ?? null) : null;
}

export function pageTrailFor(prev: Location | null, next: Location, action: Action, known: (key: string) => Trail | undefined, onSheet = false): Trail | null {
  const path = next.pathname;
  if (!prev || action === 'POP' || path === '/' || isProfile(path) || boardOfThread(path) !== null || boardOfPage(path) !== null) return null;
  const before = known(prev.key);
  if (action === 'REPLACE') return before ?? null;
  if (groupOfPage(path) !== null && groupOfPage(prev.pathname) !== null) return before ? { ...before, depth: before.depth + (onSheet ? 2 : 1) } : null;
  return { origin: prev.pathname + prev.search + prev.hash, depth: 1 };
}

function noteLocation(next: Location, action: Action): void {
  const known = (key: string) => trails.get(key);
  const trail = trailFor(last, next, action, known, openedOnSheet()) ?? boardTrailFor(last, next, action, known) ?? pageTrailFor(last, next, action, known, openedOnSheet());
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

export function stepsToHome(key: string): number | null {
  const trail = trails.get(key);
  return trail && homeOrigin(trail.origin) ? trail.depth : null;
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
  steps?: number;
  replace?: boolean;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

const PHONE_BOARDS = '/?view=boards';
const PHONE_GROUPS = '/?view=groups';

const pathOf = (origin: string): string => origin.split(/[?#]/)[0] ?? '';

export function phoneBackLabel(origin: string): string {
  if (homeOrigin(origin)) return /[?&]view=(boards|groups|profile)\b/.exec(origin)?.[1] ?? 'bulletin';
  const path = pathOf(origin);
  if (path === '/board') return 'boards';
  if (boardOfThread(path) !== null) return 'thread';
  const [head, name] = path.split('/').filter(Boolean);
  if (head === 'profile' && name) return decodeURIComponent(name);
  if (head === 'groups') return name ? 'group' : 'groups';
  if (head === 'news' || head === 'people') return head;
  const board = boardOfPage(path);
  return board === null ? 'back' : path.endsWith('/archive') ? 'archive' : `/${board}/`;
}

export const backWords = (label: string): string => `back to ${label === 'back' ? 'last page' : label}`;

export function leadsToBoard(origin: string, board: string): boolean {
  return boardOfPage(pathOf(origin)) === board;
}

export function phoneParent(path: string): PhoneBack {
  const thread = boardOfThread(path);
  const board = boardOfPage(path);
  const archive = board !== null && path.replace(/\/$/, '').endsWith('/archive');
  const above = thread !== null ? `/board/${thread}` : archive ? `/board/${board}` : null;
  if (above !== null) return { to: above, label: phoneBackLabel(above), replace: true };
  const to = groupOfPage(path) !== null ? PHONE_GROUPS : board !== null ? PHONE_BOARDS : '/';
  return { to, label: phoneBackLabel(to), replace: board === null && !isProfile(path) };
}

function stepsBack(path: string, trail: Trail, walked: boolean): boolean {
  const thread = boardOfThread(path);
  if (thread !== null && leadsToBoard(trail.origin, thread)) return true;
  if (trail.left) return false;
  if (thread !== null) return groupOfPage(pathOf(trail.origin)) !== null;
  return boardOfPage(path) === null || walked;
}

export function usePhoneBack(): PhoneBack {
  const { key, pathname } = useLocation();
  const navigate = useNavigate();
  const trail = trails.get(key);
  if (!trail || !stepsBack(pathname, trail, walked.has(key))) return phoneParent(pathname);
  return {
    to: trail.origin,
    label: phoneBackLabel(trail.origin),
    steps: trail.depth,
    onClick: (e) => {
      if (!plainClick(e)) return;
      e.preventDefault();
      void navigate(-trail.depth);
    }
  };
}
