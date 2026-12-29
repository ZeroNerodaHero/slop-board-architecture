const KEY = 'shield-wiping';
const EVERYONE = '*';

const BOXES = [() => localStorage, () => sessionStorage];

const inBoxes = <T>(ask: (box: Storage) => T | null): T | null => {
  for (const box of BOXES) {
    try {
      const found = ask(box());
      if (found) return found;
    } catch {}
  }
  return null;
};

export const unfinishedWipe = (): string | null => inBoxes((box) => box.getItem(KEY));

export const ownersOf = (mark: string): string[] | null => {
  const owners = mark.split(' ').slice(1);
  return owners.includes(EVERYONE) ? null : owners;
};

export function wipeBegins(owner = EVERYONE): string | null {
  const before = unfinishedWipe();
  const owners = new Set([...(before?.split(' ').slice(1) ?? []), owner]);
  const mark = [`${Date.now()}.${Math.random().toString(36).slice(2)}`, ...(owners.has(EVERYONE) ? [EVERYONE] : owners)].join(' ');
  return inBoxes((box) => {
    try {
      box.setItem(KEY, mark);
      return mark;
    } catch {
      box.removeItem(KEY);
      return null;
    }
  });
}

export function wipeEnds(mark: string): void {
  inBoxes((box) => {
    if (box.getItem(KEY) === mark) box.removeItem(KEY);
    return null;
  });
}
