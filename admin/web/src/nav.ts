import { useEffect, useState } from 'react';

export type Route =
  | { kind: 'overview' }
  | { kind: 'accounts' }
  | { kind: 'blog' }
  | { kind: 'news' }
  | { kind: 'bans' }
  | { kind: 'uploads' }
  | { kind: 'search'; list: 'users' | 'groups' }
  | { kind: 'user'; id: string }
  | { kind: 'group'; name: string }
  | { kind: 'boards' }
  | { kind: 'board'; slug: string }
  | { kind: 'thread'; slug: string; thread: string };

export function isAuditPath(path: string): boolean {
  return /^\/audit\/?$/.test(path);
}

export function routeOf(path: string): Route {
  if (/^\/users\/?$/.test(path)) return { kind: 'search', list: 'users' };
  if (/^\/groups\/?$/.test(path)) return { kind: 'search', list: 'groups' };
  if (/^\/accounts\/?$/.test(path)) return { kind: 'accounts' };
  if (/^\/blog\/?$/.test(path)) return { kind: 'blog' };
  const page = /^\/(news|bans|uploads)\/?$/.exec(path);
  if (page) return { kind: page[1] as 'news' | 'bans' | 'uploads' };
  if (/^\/boards\/?$/.test(path)) return { kind: 'boards' };
  const b = /^\/boards\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  if (b) {
    try {
      const slug = decodeURIComponent(b[1]);
      return b[2] ? { kind: 'thread', slug, thread: decodeURIComponent(b[2]) } : { kind: 'board', slug };
    } catch {
      return { kind: 'boards' };
    }
  }
  const m = /^\/users\/([0-9a-f-]{36})\/?$/i.exec(path);
  if (m) return { kind: 'user', id: m[1].toLowerCase() };
  const g = /^\/groups\/([^/]+)\/?$/.exec(path);
  if (g) {
    try {
      return { kind: 'group', name: decodeURIComponent(g[1]).toLowerCase() };
    } catch {
      return { kind: 'overview' };
    }
  }
  return { kind: 'overview' };
}

const EVENT = 'admin:navigate';

export function go(path: string): void {
  if (window.location.pathname === path) return;
  window.history.pushState(null, '', path);
  window.dispatchEvent(new Event(EVENT));
  window.scrollTo(0, 0);
}

export function userPath(id: string): string {
  return `/users/${id}`;
}

export function groupPath(name: string): string {
  return `/groups/${encodeURIComponent(name)}`;
}

export function boardPath(slug: string, thread?: string): string {
  return `/boards/${encodeURIComponent(slug)}${thread ? `/${encodeURIComponent(thread)}` : ''}`;
}

export function postPath(slug: string, thread: string, post: number): string {
  return `${boardPath(slug, thread)}#${post}`;
}

export function postOf(hash: string): number | null {
  return /^#\d{1,15}$/.test(hash) ? Number(hash.slice(1)) : null;
}

export function openThread(slug: string, thread: string, stay: boolean): void {
  const path = boardPath(slug, thread);
  if (window.location.pathname === path) return;
  if (routeOf(window.location.pathname).kind === 'thread') window.history.replaceState(window.history.state, '', path);
  else window.history.pushState({ overBoard: true }, '', path);
  window.dispatchEvent(new Event(EVENT));
  if (!stay) window.scrollTo(0, 0);
}

let leaving = false;

export function leaveThread(slug: string): void {
  if (leaving) return;
  if (window.history.state?.overBoard) {
    leaving = true;
    window.addEventListener('popstate', () => (leaving = false), { once: true });
    window.history.back();
    return;
  }
  window.history.replaceState(null, '', boardPath(slug));
  window.dispatchEvent(new Event(EVENT));
}

let stepped = false;

export const steppedHere = () => stepped;

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.pathname));
  useEffect(() => {
    const sync = (e: Event) => {
      stepped = e.type === 'popstate';
      setRoute(routeOf(window.location.pathname));
    };
    window.addEventListener('popstate', sync);
    window.addEventListener(EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(EVENT, sync);
    };
  }, []);
  return route;
}

export function linkClick(path: string, open: () => void = () => go(path)) {
  return (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open();
  };
}
