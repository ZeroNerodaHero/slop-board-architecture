import { lastLogin, loginChangedSince } from '@/infra/login-mark';

const KEY = 'groups-mark';

interface Kept {
  state: { dataUpdatedAt: number };
  isStaleByTime(ms: number): boolean;
}

let changedAt = 0;

export function tellGroupsChanged(): void {
  changedAt = Date.now();
  try {
    localStorage.setItem(KEY, String(changedAt));
  } catch {}
}

function lastChange(): number {
  try {
    changedAt = Math.max(changedAt, Number(localStorage.getItem(KEY)) || 0);
  } catch {}
  return changedAt;
}

const groupsChangedSince = (at: number): boolean => lastChange() >= at;

export const groupsMark = (): string => `${lastChange()} ${lastLogin()}`;

export const olderThan = (ms: number) => (kept: Kept) => kept.isStaleByTime(ms);

export const olderThanOrRegrouped = (ms: number) => (kept: Kept) =>
  kept.isStaleByTime(ms) || groupsChangedSince(kept.state.dataUpdatedAt) || loginChangedSince(kept.state.dataUpdatedAt);
