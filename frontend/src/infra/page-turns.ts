import { useState } from 'react';
import { type Location, useLocation, useNavigationType } from 'react-router-dom';

export interface PageAt {
  pathname: string;
  turns: number;
}

export const RENAMED = { renamed: true };

const isRenamed = (state: unknown): boolean => (state as Partial<typeof RENAMED> | null)?.renamed === true;

export function pageAfter(at: PageAt, { pathname, state }: Pick<Location, 'pathname' | 'state'>, how: string): PageAt {
  if (pathname === at.pathname) return at;
  return { pathname, turns: how === 'REPLACE' && isRenamed(state) ? at.turns : at.turns + 1 };
}

export function usePageTurns(): number {
  const here = useLocation();
  const how = useNavigationType();
  const [at, setAt] = useState<PageAt>({ pathname: here.pathname, turns: 0 });
  const now = pageAfter(at, here, how);
  if (now !== at) setAt(now);
  return now.turns;
}
