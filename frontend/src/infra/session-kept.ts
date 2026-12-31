import { lastLogin } from './login-mark.ts';

export const lastOut = (): string => lastLogin().split(' ')[1] ?? '';

export function readKept<T>(key: string): { list: T[]; left: boolean } {
  try {
    const kept = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { out?: unknown; list?: unknown } | null;
    if (Array.isArray(kept?.list)) return { list: kept.list as T[], left: kept.out !== lastOut() };
  } catch {
    return { list: [], left: false };
  }
  return { list: [], left: false };
}

export function writeKept(key: string, list: unknown[], out = lastOut()): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ out, list }));
  } catch {
    return;
  }
}
