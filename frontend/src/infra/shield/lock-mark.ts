const KEY = 'shield-lock';
const OPENING = 'opening';

export type LockChange = 'locked' | 'open';

const read = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

const changeOf = (mark: string | null): LockChange | null => {
  const change = mark?.split(' ')[0];
  return change === 'locked' || change === 'open' ? change : null;
};

let seen = read();
let locks = 0;
let onChange: ((change: LockChange) => void) | null = null;

const look = () => {
  const now = read();
  const change = changeOf(now);
  if (now === seen) return;
  seen = now;
  if (!change) return;
  if (change === 'locked') locks++;
  onChange?.(change);
};

export const countLock = (): void => {
  locks++;
};

export const noLockSince = (): (() => boolean) => {
  look();
  const from = locks;
  return () => {
    look();
    return locks === from;
  };
};

export const lastLockStands = (): (() => boolean) => {
  const mark = seen;
  return () => read() === mark;
};

const write = (what: LockChange | typeof OPENING): void => {
  const mark = `${what} ${Date.now()}.${Math.random().toString(36).slice(2)}`;
  try {
    localStorage.setItem(KEY, mark);
    seen = mark;
  } catch {}
};

export function unlockBegins(): void {
  if (changeOf(seen) === 'locked' && read() === seen) write(OPENING);
}

export function tellLock(change: LockChange): void {
  if (change === 'locked' || read() === seen) write(change);
}

export function onLockElsewhere(run: (change: LockChange) => void): void {
  if (typeof window === 'undefined') return;
  onChange = run;
  window.addEventListener('storage', look);
  window.addEventListener('pageshow', look);
  document.addEventListener('visibilitychange', look);
}
