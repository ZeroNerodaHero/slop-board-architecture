type Presses = [page: string, n: number];

const KEY = 'save-presses';
const PAGES_KEPT = 5;

export const SAVE_PAGE = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

const isPresses = (one: unknown): one is Presses => Array.isArray(one) && one.length === 2 && typeof one[0] === 'string' && Number.isSafeInteger(one[1]);

export function earlierPages(): Presses[] {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter(isPresses).filter(([page]) => page !== SAVE_PAGE).slice(1 - PAGES_KEPT) : [];
  } catch {
    return [];
  }
}

export function pressedIn(n: number): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...earlierPages(), [SAVE_PAGE, n]]));
  } catch {
    return;
  }
}
