import { lastLogin } from '@/infra/login-mark';
import { wipe } from '@/infra/shield/db';

const KEY = 'shield-leaving';

const loginOf = (mark: string) => mark.split(' ')[0]!;

const read = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

const drop = (login: string): void => {
  try {
    if (read() === login) localStorage.removeItem(KEY);
  } catch {}
};

let clearing: Promise<boolean> | null = null;

export function markPress(login: string): void {
  try {
    localStorage.setItem(KEY, loginOf(login));
  } catch {}
}

export function pressFailed(login: string): void {
  if (loginOf(login) === loginOf(lastLogin())) drop(loginOf(login));
}

export async function clearNow(login: string): Promise<void> {
  if (await wipe()) drop(loginOf(login));
}

export function clearLeft(signedIn: boolean, leaving: boolean): void {
  const left = read();
  if (left === null) return;
  if (signedIn && left === loginOf(lastLogin())) {
    if (!leaving) drop(left);
    return;
  }
  clearing = wipe(undefined, () => read() === left).then((done) => {
    if (done) drop(left);
    return done;
  });
}

export const leftCleared = (): Promise<boolean> | null => clearing;
