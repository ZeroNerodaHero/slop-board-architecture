const KEY = 'shield-lock';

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

export function tellLock(change: LockChange): void {
  if (change === 'open' && changeOf(read()) !== 'locked') return;
  seen = `${change} ${Date.now()}.${Math.random().toString(36).slice(2)}`;
  try {
    localStorage.setItem(KEY, seen);
  } catch {}
}

export function onLockElsewhere(run: (change: LockChange) => void): void {
  if (typeof window === 'undefined') return;
  const check = () => {
    const now = read();
    const change = changeOf(now);
    if (now === seen || !change) return;
    seen = now;
    run(change);
  };
  window.addEventListener('storage', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
}
