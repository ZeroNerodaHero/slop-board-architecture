import { onChunkReload } from '@/infra/chunk-reload';
import { keepFailed, nextTurn } from '@/infra/failed-lines';
import { lastLogin } from '@/infra/login-mark';

const KEY = 'reload-words';

export interface TypedWords {
  by: string;
  place: string;
  text: string;
}

interface Kept {
  by: string;
  login: string;
  words: [place: string, text: string][];
}

interface Boxes {
  owner: () => string | null;
  typed: () => TypedWords[];
}

let boxes: Boxes = { owner: () => null, typed: () => [] };
let reloads = 0;
let closed: TypedWords[] = [];

export function readBoxes(from: Boxes): void {
  boxes = from;
}

export function boxCloses(typed: TypedWords[]): void {
  if (reloads > 0) closed = [...closed, ...typed];
}

function write(): void {
  const by = boxes.owner();
  const words = new Map([...closed, ...boxes.typed()].filter((one) => one.by === by).map((one) => [one.place, one.text]));
  if (!by || words.size === 0) return;
  const kept: Kept = { by, login: lastLogin(), words: [...words] };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept));
  } catch {}
}

onChunkReload(() => {
  if (reloads++ === 0) window.addEventListener('pagehide', write);
  return () => {
    if (--reloads > 0) return;
    closed = [];
    window.removeEventListener('pagehide', write);
  };
});

const isPair = (one: unknown): one is Kept['words'][number] => Array.isArray(one) && typeof one[0] === 'string' && typeof one[1] === 'string';

function take(): Kept | null {
  try {
    const text = sessionStorage.getItem(KEY);
    if (text === null) return null;
    sessionStorage.removeItem(KEY);
    const kept = JSON.parse(text) as Kept | null;
    return Array.isArray(kept?.words) && kept.words.every(isPair) ? kept : null;
  } catch {
    return null;
  }
}

export function dropReloadWords(): void {
  take();
}

export function giveBackWords(id: string | null | undefined, name: string | null): void {
  const kept = take();
  if (!kept || !id || !name || kept.by !== id || kept.login !== lastLogin()) return;
  for (const [place, text] of kept.words) keepFailed({ turn: nextTurn(), who: name, place, key: crypto.randomUUID(), text, reply: null, pictures: [], video: null, voice: null, after: null });
}
