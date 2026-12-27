import { onChunkReload } from '@/infra/chunk-reload';
import { keepFailed, nextTurn } from '@/infra/failed-lines';
import { lastLogin } from '@/infra/login-mark';

const KEY = 'reload-words';

export interface TypedWords {
  by: string;
  place: string;
  text: string;
  uid?: string;
}

interface Kept {
  by: string;
  login: string;
  words: [place: string, text: string, uid?: string][];
}

interface Boxes {
  owner: () => string | null;
  typed: () => TypedWords[];
}

let boxes: Boxes = { owner: () => null, typed: () => [] };
let reloads = 0;
const closed = new Map<string, TypedWords[]>();

export function readBoxes(from: Boxes): void {
  boxes = from;
}

export function boxCloses(room: string, typed: TypedWords[]): void {
  if (reloads > 0) closed.set(room, typed);
}

export function boxOpens(room: string): TypedWords[] | null {
  const typed = closed.get(room) ?? null;
  closed.delete(room);
  return typed;
}

export function closedWordsSent(room: string, place: string, text: string): void {
  const typed = closed.get(room);
  if (typed) closed.set(room, typed.filter((one) => one.place !== place || one.text !== text));
}

function write(): void {
  const by = boxes.owner();
  const words = new Map([...[...closed.values()].flat(), ...boxes.typed()].filter((one) => one.by === by).map((one) => [one.place, one] as const));
  if (!by || words.size === 0) return;
  const kept: Kept = { by, login: lastLogin(), words: [...words.values()].map(({ place, text, uid }) => (uid ? [place, text, uid] : [place, text])) };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept));
  } catch {}
}

onChunkReload(() => {
  if (reloads++ === 0) window.addEventListener('pagehide', write);
  return () => {
    if (--reloads > 0) return;
    closed.clear();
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
  for (const [place, text, uid] of kept.words) keepFailed({ turn: nextTurn(), who: name, place, uid, key: crypto.randomUUID(), text, reply: null, pictures: [], video: null, voice: null, after: null });
}
