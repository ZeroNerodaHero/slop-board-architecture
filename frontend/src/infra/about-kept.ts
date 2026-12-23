import type { AboutBlock } from '@/infra/about-blocks';

const PREFIX = 'about-kept:';

export interface KeptEdit {
  by: string;
  blocks: AboutBlock[];
  cols: number;
  base: string;
  sent: string[];
  pubs: string[];
}

const keyOf = (id: string, name: string) => `${PREFIX}${id}:${name}`;

const words = (raw: unknown): raw is string[] => Array.isArray(raw) && raw.every((w) => typeof w === 'string');

function parsed(raw: string | null): KeptEdit | null {
  if (!raw) return null;
  const k = JSON.parse(raw) as Partial<KeptEdit> | null;
  const whole =
    k &&
    typeof k.by === 'string' &&
    typeof k.base === 'string' &&
    typeof k.cols === 'number' &&
    words(k.sent) &&
    words(k.pubs) &&
    Array.isArray(k.blocks) &&
    k.blocks.every((b) => b && typeof b === 'object' && typeof b.id === 'string' && typeof b.kind === 'string');
  return whole ? (k as KeptEdit) : null;
}

export function readKept(id: string, name: string): KeptEdit | null {
  try {
    return parsed(localStorage.getItem(keyOf(id, name)));
  } catch {
    return null;
  }
}

export function dropKept(id: string, name: string, by?: string): void {
  try {
    const key = keyOf(id, name);
    if (by !== undefined && readKept(id, name)?.by !== by) return;
    localStorage.removeItem(key);
  } catch {}
}

export function writeKept(id: string, name: string, edit: KeptEdit): void {
  try {
    localStorage.setItem(keyOf(id, name), JSON.stringify(edit));
  } catch {
    dropKept(id, name);
  }
}

export function keepOnlyOf(id: string | null): void {
  try {
    const own = id === null ? null : keyOf(id, '');
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.startsWith(PREFIX) && (own === null || !key.startsWith(own))) localStorage.removeItem(key);
  } catch {}
}
