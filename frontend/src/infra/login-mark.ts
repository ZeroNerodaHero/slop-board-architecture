const KEY = 'login-mark';

type Mark = { in: string; out: string };
export type LoginChange = keyof Mark;

const read = (): Mark | null => {
  try {
    const kept = localStorage.getItem(KEY)?.split(' ');
    return kept?.length === 2 ? { in: kept[0]!, out: kept[1]! } : null;
  } catch {
    return null;
  }
};

let seen: Mark = read() ?? { in: '0', out: '0' };

export const loginChangedSince = (at: number): boolean => parseInt(seen.in) >= at || parseInt(seen.out) >= at;

export const lastLogin = (): string => {
  const now = read() ?? seen;
  return `${now.in} ${now.out}`;
};

export const allLogoutsHeard = (): boolean => (read() ?? seen).out === seen.out;

export function tellLogin(change: LoginChange): void {
  seen = { ...(read() ?? seen), [change]: `${Date.now()}.${Math.random().toString(36).slice(2)}` };
  try {
    localStorage.setItem(KEY, `${seen.in} ${seen.out}`);
  } catch {}
}

export function onLoginElsewhere(run: (change: LoginChange) => void): void {
  const check = () => {
    const was = seen;
    const now = read();
    if (!now || (now.in === was.in && now.out === was.out)) return;
    seen = now;
    run(now.out === was.out ? 'in' : 'out');
  };
  window.addEventListener('storage', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
}
