export const RENAME_DAYS = 180;
export const GROUP_NAME_CAP = 32;
export const TICKER_CAP = 4;
const HOUR_SECONDS = 3_600;
const DAY_SECONDS = 86_400;

export function renameWait(renamedAt: number | null | undefined, nowMs: number): number {
  if (renamedAt === null || renamedAt === undefined) return 0;
  const left = renamedAt + RENAME_DAYS * DAY_SECONDS - nowMs / 1000;
  return left > 0 ? Math.ceil(left) : 0;
}

function waitParts(seconds: number): { count: number; unit: 'day' | 'hour' } {
  const hours = Math.max(1, Math.ceil(seconds / HOUR_SECONDS));
  if (hours >= 24) return { count: Math.ceil(seconds / DAY_SECONDS), unit: 'day' };
  return { count: hours, unit: 'hour' };
}

export function renameChip(seconds: number): string {
  const { count, unit } = waitParts(seconds);
  return `${count}${unit === 'day' ? 'd' : 'h'}`;
}

export function cleanTicker(raw: string): string {
  return raw
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, TICKER_CAP);
}

export function renameTip(seconds: number, what = 'group name'): string {
  const { count, unit } = waitParts(seconds);
  return `${what} locked for ${count} ${unit}${count === 1 ? '' : 's'}`;
}
