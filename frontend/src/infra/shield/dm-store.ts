import { b64u, fromUtf8, random, utf8 } from './codec.ts';
import { del, get, put, within } from './db.ts';
import { newSeenBook, type SeenBook, seenPairs } from './dm-logic.ts';
import { type Inner, parseInner } from './inner.ts';
import type { PublicKey } from './keys.ts';
import { gcmOpen, gcmSeal } from './primitives.ts';

export type Cached = { id: number; from: string; at: number; mid: string; inner: Inner };

type Sealed = { k: string; iv: Uint8Array; ct: Uint8Array };

export const dmPlace = (a: string, b: string) => `dm:${[a, b].sort().join(':')}`;

const keyOf = (place: string, id: number) => `${place}:${String(id).padStart(20, '0')}`;
const aad = (key: string) => utf8(`nodentity/shield/v1/cache:${key}`);

async function openCached(cache: CryptoKey, row: Sealed): Promise<Cached | null> {
  try {
    const raw = JSON.parse(fromUtf8(await gcmOpen(cache, row.iv, row.ct, aad(row.k)))) as Partial<Cached>;
    const inner = parseInner(raw.inner);
    if (!inner || typeof raw.id !== 'number' || typeof raw.from !== 'string' || typeof raw.at !== 'number' || typeof raw.mid !== 'string') return null;
    return { id: raw.id, from: raw.from, at: raw.at, mid: raw.mid, inner };
  } catch {
    return null;
  }
}

export async function cachePut(cache: CryptoKey, place: string, entry: Cached, still = () => true): Promise<void> {
  const k = keyOf(place, entry.id);
  const iv = random(12);
  const ct = await gcmSeal(cache, iv, utf8(JSON.stringify(entry)), aad(k));
  if (!still()) return;
  await put('cache', k, { k, iv, ct } satisfies Sealed);
}

export async function cacheGet(cache: CryptoKey, place: string, id: number): Promise<Cached | null> {
  const row = await get<Sealed>('cache', keyOf(place, id));
  return row ? openCached(cache, row) : null;
}

export const cacheDel = (place: string, id: number) => del('cache', keyOf(place, id));

export async function cacheAll(cache: CryptoKey, place: string): Promise<Cached[]> {
  const rows = await within<Sealed>('cache', `${place}:`, `${place}:￿`);
  const out: Cached[] = [];
  for (const row of rows) {
    const entry = await openCached(cache, row);
    if (entry) out.push(entry);
  }
  return out;
}

const books = new Map<string, Promise<SeenBook>>();

export function seenBook(sender: string): Promise<SeenBook> {
  let book = books.get(sender);
  if (!book) {
    book = get<{ pairs: [string, number][] }>('seen', sender)
      .then((row) => newSeenBook(row?.pairs ?? []))
      .catch(() => newSeenBook());
    books.set(sender, book);
  }
  return book;
}

export const keepSeen = (sender: string, book: SeenBook) => put('seen', sender, { pairs: seenPairs(book) }).catch(() => undefined);

export type Pinned = { kid: string; ed: string; x: string; first_seen: number; verified_kid: string | null; untold?: boolean };

let unstored = new Map<string, Pinned>();

export const forgetBooks = () => {
  books.clear();
  unstored = new Map();
};

const keepPin = (pins: Map<string, Pinned>, userId: string, pin: Pinned): Promise<void> =>
  put('peers', userId, pin).then(
    () => void pins.delete(userId),
    () => void pins.set(userId, pin)
  );

export async function pinPeer(key: PublicKey): Promise<{ pin: 'first' | 'same' | 'changed'; verified: boolean; untold: boolean }> {
  const kid = b64u.encode(key.kid);
  const pins = unstored;
  const stored = pins.has(key.userId) ? undefined : await get<Pinned>('peers', key.userId);
  const had = pins.get(key.userId) ?? stored;
  if (had && had.kid === kid) {
    if (pins.has(key.userId)) await keepPin(pins, key.userId, had);
    return { pin: 'same', verified: had.verified_kid === kid, untold: had.untold === true };
  }
  await keepPin(pins, key.userId, { kid, ed: b64u.encode(key.ed25519), x: b64u.encode(key.x25519), first_seen: Date.now(), verified_kid: null, untold: !!had });
  return { pin: had ? 'changed' : 'first', verified: false, untold: !!had };
}

export async function markVerified(userId: string, kid: string | null, still = () => true): Promise<boolean> {
  const had = await get<Pinned>('peers', userId);
  if (!had || !still() || (kid && had.kid !== kid)) return false;
  await put('peers', userId, { ...had, verified_kid: kid, untold: !kid && had.untold === true } satisfies Pinned);
  return true;
}

export async function markTold(userId: string, kid: string): Promise<void> {
  const waiting = unstored.get(userId);
  if (waiting?.kid === kid) unstored.set(userId, { ...waiting, untold: false });
  const had = await get<Pinned>('peers', userId);
  if (had?.untold && had.kid === kid) await put('peers', userId, { ...had, untold: false } satisfies Pinned);
}
