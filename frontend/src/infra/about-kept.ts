import type { AboutBlock } from '@/infra/about-blocks';

const PREFIX = 'about-kept:';
const LEAVING = 'about-kept-leaving';
const KEPT_DAYS = 30;
const KEPT_MS = KEPT_DAYS * 86_400_000;

export interface KeptEdit {
  by: string;
  at: number;
  blocks: AboutBlock[];
  cols: number;
  base: string;
  sent: string[];
  whole: string[];
  prints: string[];
}

const keyOf = (id: string) => `${PREFIX}${id}:`;

const keptKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key) => key?.startsWith(PREFIX)) as string[];

const words = (raw: unknown): raw is string[] => Array.isArray(raw) && raw.every((w) => typeof w === 'string');

function parsed(raw: string | null): KeptEdit | null {
  let k: Partial<KeptEdit> | null;
  try {
    k = JSON.parse(raw ?? 'null') as Partial<KeptEdit> | null;
  } catch {
    return null;
  }
  const whole =
    k &&
    typeof k.by === 'string' &&
    typeof k.at === 'number' &&
    Date.now() - k.at < KEPT_MS &&
    typeof k.base === 'string' &&
    typeof k.cols === 'number' &&
    words(k.sent) &&
    words(k.whole) &&
    words(k.prints) &&
    Array.isArray(k.blocks) &&
    k.blocks.every((b) => b && typeof b === 'object' && typeof b.id === 'string' && typeof b.kind === 'string');
  return whole ? (k as KeptEdit) : null;
}

export function readKept(id: string): KeptEdit | null {
  try {
    return parsed(localStorage.getItem(keyOf(id)));
  } catch {
    return null;
  }
}

export function dropKept(id: string, by?: string): void {
  try {
    if (by !== undefined && readKept(id)?.by !== by) return;
    localStorage.removeItem(keyOf(id));
  } catch {}
}

export function writeKept(id: string, edit: KeptEdit): boolean {
  try {
    localStorage.setItem(keyOf(id), JSON.stringify(edit));
    return true;
  } catch {
    dropKept(id);
    return false;
  }
}

function versioned(edit: KeptEdit): KeptEdit {
  if (edit.whole || !words(edit.sent)) return edit;
  return { ...edit, base: 'p:', sent: [], whole: [], prints: [edit.base, ...edit.sent].map((print) => `p:${print}`) };
}

function dated(raw: string | null): KeptEdit | null {
  try {
    const edit = versioned({ at: Date.now(), ...JSON.parse(raw ?? 'null') });
    return parsed(JSON.stringify({ ...edit, at: Math.min(edit.at, Date.now()) }));
  } catch {
    return null;
  }
}

function adopt(id: string, name: string | null): void {
  const own = keyOf(id);
  const old = keptKeys().filter((key) => key.startsWith(own) && key !== own);
  old.sort((a, b) => Number(b === own + name) - Number(a === own + name));
  for (const key of old) {
    const edit = dated(localStorage.getItem(key));
    localStorage.removeItem(key);
    if (edit && !readKept(id)) writeKept(id, edit);
  }
}

export function markLeaving(): void {
  try {
    if (keptKeys().length > 0) localStorage.setItem(LEAVING, '1');
  } catch {}
}

export function anyKept(): boolean {
  try {
    return keptKeys().length > 0;
  } catch {
    return false;
  }
}

export function keepOnlyOf(id: string, name: string | null): void {
  try {
    localStorage.removeItem(LEAVING);
    for (const key of keptKeys()) if (!key.startsWith(keyOf(id))) localStorage.removeItem(key);
    adopt(id, name);
    dropOldKept();
  } catch {}
}

export function dropAllKept(): void {
  try {
    localStorage.removeItem(LEAVING);
    for (const key of keptKeys()) localStorage.removeItem(key);
  } catch {}
}

function dropOldKept(): void {
  try {
    for (const key of keptKeys()) {
      const raw = localStorage.getItem(key);
      const known = parsed(raw);
      if (known && known.at <= Date.now()) continue;
      const edit = dated(raw);
      if (edit) localStorage.setItem(key, JSON.stringify(edit));
      else localStorage.removeItem(key);
    }
  } catch {}
}

export function guestKept(): void {
  try {
    if (localStorage.getItem(LEAVING) !== null) dropAllKept();
    else dropOldKept();
  } catch {}
}
