import { b64u, fromUtf8, random, utf8 } from './codec.ts';
import { del, get, keysWithin, noWipeSince, put, putIf, within } from './db.ts';
import { newSeenBook, seenAdd, type SeenBook, seenPairs } from './dm-logic.ts';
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

export async function cachePut(cache: CryptoKey, place: string, entry: Cached, still: () => boolean): Promise<void> {
  const k = keyOf(place, entry.id);
  const iv = random(12);
  const ct = await gcmSeal(cache, iv, utf8(JSON.stringify(entry)), aad(k));
  await put('cache', k, { k, iv, ct } satisfies Sealed, still);
}

export async function cacheGet(cache: CryptoKey, place: string, id: number): Promise<Cached | null> {
  const row = await get<Sealed>('cache', keyOf(place, id));
  return row ? openCached(cache, row) : null;
}

export const cacheDel = (place: string, id: number) => del('cache', keyOf(place, id));

export const cacheIds = async (place: string, from: number, to: number) => (await keysWithin('cache', keyOf(place, from), keyOf(place, to))).map((key) => Number(String(key).slice(place.length + 1)));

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

export function addSeen(sender: string, book: SeenBook, mid: string, row: number, still: () => boolean): void {
  if (!still()) return;
  seenAdd(book, mid, row);
  void put('seen', sender, { pairs: seenPairs(book) }, still).catch(() => undefined);
}

export type Pinned = { kid: string; ed: string; x: string; first_seen: number; verified_kid: string | null; untold?: boolean };

type Held = { pin: Pinned; over: string | undefined };

let unstored = new Map<string, Held>();

export const forgetBooks = () => {
  books.clear();
  unstored = new Map();
};

export async function pinPeer(key: PublicKey): Promise<{ pin: 'first' | 'same' | 'changed'; verified: boolean; untold: boolean }> {
  const { userId } = key;
  const kid = b64u.encode(key.kid);
  const still = noWipeSince();
  const pins = unstored;
  let stored: Pinned | undefined;
  try {
    stored = await get<Pinned>('peers', userId);
  } catch (err) {
    if (!pins.has(userId)) throw err;
  }
  for (;;) {
    const held = pins.get(userId);
    const waiting = held && (!stored || stored.kid === held.over) ? held.pin : undefined;
    const had = waiting ?? stored;
    const same = had?.kid === kid;
    const pin = same ? 'same' : had ? 'changed' : 'first';
    const note = same ? had : { kid, ed: b64u.encode(key.ed25519), x: b64u.encode(key.x25519), first_seen: Date.now(), verified_kid: null, untold: !!had };
    const over = stored?.kid ?? held?.over;
    const fits = (there?: Pinned) => !there || there.kid === over;
    let kept = note;
    if (!same || waiting) {
      try {
        const there = await putIf<Pinned>('peers', userId, note, fits, still);
        if (there && !fits(there)) {
          stored = there;
          if (there.kid !== kid) continue;
          kept = there;
        }
      } catch {
        if (pins.get(userId) !== held) continue;
        pins.set(userId, { pin: note, over });
        return { pin, verified: note.verified_kid === kid, untold: note.untold === true };
      }
    }
    if (pins.get(userId) === held) pins.delete(userId);
    return { pin, verified: kept.verified_kid === kid, untold: note.untold === true || kept.untold === true };
  }
}

export async function markVerified(userId: string, kid: string | null, still = () => true): Promise<boolean> {
  const kept = noWipeSince();
  const had = await get<Pinned>('peers', userId);
  if (!had || !still() || (kid && had.kid !== kid)) return false;
  await put('peers', userId, { ...had, verified_kid: kid, untold: !kid && had.untold === true } satisfies Pinned, kept);
  return true;
}

export async function markTold(userId: string, kid: string): Promise<void> {
  const still = noWipeSince();
  const waiting = unstored.get(userId);
  if (waiting?.pin.kid === kid) unstored.set(userId, { ...waiting, pin: { ...waiting.pin, untold: false } });
  const had = await get<Pinned>('peers', userId);
  if (had?.untold && had.kid === kid) await put('peers', userId, { ...had, untold: false } satisfies Pinned, still);
}
