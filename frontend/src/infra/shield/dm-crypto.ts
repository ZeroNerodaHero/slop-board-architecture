import { api, ApiError, type DmLine, type DmReply, messageOf, type ShieldKey } from '@/infra/api';
import { accountAtom, loginRefused, mayRecover, meAtom, myIdAtom, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { append, dmActiveAtom, dmResultsAtom, dmsAtom, dmThreadsAtom, find, lineOf, NOT_LOADED, patchLine, patchShield, patchThread, type SealedParts, setDmPrompt, showDmNotice, viewOf } from '@/infra/atoms/dm-atoms';
import { shieldPreviewsAtom } from '@/infra/atoms/settings-atoms';
import { loadShield, shieldCacheKey, shieldSigner } from '@/infra/atoms/shield-atoms';
import { openUnlockSheet, shieldConfigAtom, shieldStateAtom } from '@/infra/atoms/shield-state';
import { askAgain } from '@/infra/ask-again';
import { codeFree } from '@/infra/code-text';
import { firstLink, namesUnplayedVideo } from '@/infra/link-embed';
import { encodeEmotes, plainEmotes } from '@/infra/emotes';
import { nextTurn } from '@/infra/failed-lines';
import { b64u } from '@/infra/shield/codec';
import { noWipeSince } from '@/infra/shield/db';
import { fitBlobs, KEYS_CHANGED, keysChangedOf, mentionsOf, midOf, type SealedState, seenCheck, SKEW_MS, UNLOCK_FIRST } from '@/infra/shield/dm-logic';
import { addSeen, cacheAll, cacheDel, cacheGet, cacheIds, cachePut, dmPlace, markTold, markVerified, pinPeer, sawKept, seenBook } from '@/infra/shield/dm-store';
import { openDm as openEnvelope, sealDm } from '@/infra/shield/envelope';
import { controlInner, type EmbedCard, type Inner, type MediaRef, textInner } from '@/infra/shield/inner';
import { fromWire, type PublicKey } from '@/infra/shield/keys';
import type { Signer } from '@/infra/shield/primitives';
import { parseLocalSearch, searchLocal } from '@/infra/shield/search';
import { blobsOf, mediaOf } from '@/infra/shield/shown';
import { store } from '@/infra/store';
import { embedOf } from '@/shared-components/ChatEmbeds';

const SEALED_CHARS = 500;
const QUOTE_CHARS = 120;
const NO_PEER_KEY = "they haven't set up private messaging";
const CHECK_CODE = 'keys changed. check the safety code';
const TRY_AGAIN = 'keys changed. try again';
const TOO_LONG = 'that took too long. try again';
const KEY_WAIT_MS = 10_000;

function refused(error: string, name?: string, show: (words: string) => void = showDmNotice): string {
  if (name && error === UNLOCK_FIRST) {
    setDmPrompt(name, 'unlock');
    openUnlockSheet();
  }
  else if (name && error === NO_PEER_KEY) setDmPrompt(name, 'nudge');
  else show(error);
  return error;
}

const accountStays = () => {
  const myId = store.get(myIdAtom);
  return () => store.get(myIdAtom) === myId;
};

const checkedKeys = new Map<string, { kid: string; told: number | null }>();
const stopNext = new Set<string>();

async function pinKey(key: PublicKey) {
  const same = accountStays();
  const pinned = await pinPeer(key);
  const kid = b64u.encode(key.kid);
  const last = checkedKeys.get(key.userId);
  if (same() && last?.kid !== kid) checkedKeys.set(key.userId, { kid, told: last || pinned.untold ? null : 0 });
  return pinned;
}

function checkedAs(key: PublicKey) {
  const now = checkedKeys.get(key.userId);
  return now?.kid === b64u.encode(key.kid) ? now : null;
}

function tell(key: PublicKey) {
  const now = checkedAs(key);
  if (now) now.told ??= nextTurn();
}

function keepTold(key: PublicKey) {
  const now = checkedAs(key);
  if (now && now.told !== null) void markTold(key.userId, now.kid).catch(() => undefined);
}

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(TOO_LONG)), KEY_WAIT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function changedFor(press: number, name: string, key: PublicKey, came?: ShieldKey): Promise<boolean> {
  const same = accountStays();
  const { verified, untold } = await inTime(pinKey(key));
  if (!same()) throw new Error(NOT_LOADED);
  const now = checkedAs(key);
  if (now && stopNext.delete(key.userId)) now.told = null;
  const told = now?.told ?? null;
  const changed = told === null || told > press;
  if (came) patchThread(name, { keys: { me: store.get(dmThreadsAtom)[name]?.keys?.me ?? null, them: came }, verified });
  if (!shows(name, key)) return changed;
  if (changed) patchThread(name, { verified, keysChanged: true });
  tell(key);
  if (untold) keepTold(key);
  return changed;
}

export function sawKeys(name: string) {
  const key = peerKeyOf(name);
  if (key) keepTold(key);
}

const asKey = (x: unknown): ShieldKey | null => (x && typeof x === 'object' && typeof (x as ShieldKey).kid === 'string' && typeof (x as ShieldKey).user_id === 'string' ? (x as ShieldKey) : null);

function peerKeyOf(name: string): PublicKey | null {
  const them = store.get(dmThreadsAtom)[name]?.keys?.them;
  const key = them ? fromWire(them) : null;
  return key && key.userId === them?.user_id ? key : null;
}

function shows(name: string, key: PublicKey): boolean {
  const shown = peerKeyOf(name);
  return !!shown && b64u.encode(shown.kid) === b64u.encode(key.kid);
}

async function takeKeys(name: string, keys: { me: unknown; them: unknown }) {
  const same = accountStays();
  const me = asKey(keys.me);
  const them = asKey(keys.them);
  patchThread(name, { keys: { me: me?.kid ?? null, them } });
  const signer = shieldSigner();
  if (signer && me && me.kid !== b64u.encode(signer.kid)) void loadShield();
  await inTime(checkPeerKey(name, them)).catch(() => undefined);
  const key = same() ? peerKeyOf(name) : null;
  if (!key) return;
  tell(key);
  keepTold(key);
}

async function remember(name: string, id: number, at: number, mid: string, inner: Inner | null) {
  const still = noWipeSince();
  const signer = shieldSigner();
  if (!signer) return;
  addSeen(signer.userId, await seenBook(signer.userId), mid, id, still);
  const place = placeOf(name);
  const cache = shieldCacheKey();
  if (inner && place && cache) await cachePut(cache, place, { id, from: signer.userId, at, mid, inner }, still).catch(() => undefined);
}

async function cardFor(name: string, words: string): Promise<EmbedCard | null> {
  if (!store.get(shieldConfigAtom)?.enabled.unfurl || !store.get(shieldPreviewsAtom)) return null;
  const link = firstLink(codeFree(words));
  if (!link || embedOf(link) !== null || namesUnplayedVideo(link) || !link.startsWith('https:')) return null;
  return import('@/infra/shield/media').then((m) => m.unfurlCard(link, `dm:${name}`)).catch(() => null);
}

export async function sendSealed(name: string, text: string, reply: number | null, parts: SealedParts | null, key: string, as: string, press = nextTurn()): Promise<string | null> {
  const same = accountStays();
  if (!shieldSigner()) return refused(UNLOCK_FIRST, name);
  const them = peerKeyOf(name);
  if (!them) return refused(NO_PEER_KEY, name);
  const words = encodeEmotes(text);
  if ([...plainEmotes(words)].length > SEALED_CHARS) return refused('too long');
  try {
    if (await changedFor(press, name, them)) return refused(KEYS_CHANGED);
  } catch (err) {
    return same() ? refused(messageOf(err)) : NOT_LOADED;
  }
  const signer = shieldSigner();
  if (!signer) return refused(UNLOCK_FIRST, name);
  const images = (parts?.images ?? []) as MediaRef[];
  const video = (parts?.video ?? null) as Inner['video'];
  const audio = (parts?.audio ?? null) as Inner['audio'];
  let embed = await cardFor(name, words);
  if (!same()) return NOT_LOADED;
  const fit = fitBlobs({ images: images.length, video: !!video, poster: !!video?.poster, audio: !!audio, preview: !!embed?.image });
  if (!fit) return refused('too many files');
  if (embed?.image && !fit.preview) {
    embed = { ...embed };
    delete embed.image;
  }
  const inner = textInner(words, { mentions: mentionsOf(words), reply: reply === null ? null : { id: reply }, images, video, audio, embed });
  let sealed;
  try {
    sealed = (await sealDm(signer, them, inner)).wire;
  } catch (err) {
    return same() ? refused(messageOf(err)) : NOT_LOADED;
  }
  if (!same()) return NOT_LOADED;
  try {
    const answer = await api.sendSealedDm(name, sealed, blobsOf(inner), key, as, viewOf(name));
    if (!same()) return null;
    await remember(name, answer.id, answer.at, midOf(answer.sealed) ?? sealed.mid, inner);
    if (!same()) return null;
    const shown = await shownOf(name, inner, signer.userId);
    if (!same()) return null;
    append(name, { ...lineOf(answer), ...unlessLocked({ ...shown, lock: 'ok' }) });
    void fillQuotes(name);
    return null;
  } catch (err) {
    if (!same()) return NOT_LOADED;
    loginRefused(err);
    const changed = err instanceof ApiError ? keysChangedOf(err.data) : null;
    if (!changed) return refused(messageOf(err));
    await takeKeys(name, changed);
    return same() ? refused(KEYS_CHANGED) : NOT_LOADED;
  }
}

export async function toggleShield(name: string, on: boolean, press = nextTurn(), show = showDmNotice): Promise<'ok' | 'nudge' | 'failed'> {
  const same = accountStays();
  const locked = () => {
    refused(UNLOCK_FIRST, name);
    return 'failed' as const;
  };
  if (!shieldSigner()) return locked();
  const them = peerKeyOf(name);
  if (!them) return 'nudge';
  try {
    if (on && (await changedFor(press, name, them))) {
      refused(TRY_AGAIN, undefined, show);
      return 'failed';
    }
    const signer = shieldSigner();
    if (!signer) return locked();
    const { wire } = await sealDm(signer, them, controlInner(on ? 'on' : 'off'));
    const answer = await api.setDmShield(name, on, wire, viewOf(name));
    if (!same()) return 'failed';
    patchShield(name, { on: answer.on, by: answer.by, at: answer.at });
    await remember(name, answer.id, answer.at ?? Date.now(), wire.mid, null);
    return 'ok';
  } catch (err) {
    if (!same()) return 'failed';
    if (err instanceof ApiError && (err.data as { nudge?: unknown } | null)?.nudge === true) {
      const keys = store.get(dmThreadsAtom)[name]?.keys;
      patchThread(name, { keys: { me: keys?.me ?? null, them: null } });
      return 'nudge';
    }
    const changed = err instanceof ApiError ? keysChangedOf(err.data) : null;
    if (changed) await takeKeys(name, changed);
    if (same()) refused(changed ? TRY_AGAIN : messageOf(err), undefined, show);
    return 'failed';
  }
}

export async function acceptShield(name: string, press = nextTurn()): Promise<boolean> {
  const same = accountStays();
  const show = (words: string) => {
    if (store.get(dmActiveAtom) === name) showDmNotice(words);
  };
  const first = await toggleShield(name, true, press, show);
  if (first !== 'nudge' || !same()) return first === 'ok';
  try {
    const them = await api.shieldKeysOf(name, KEY_WAIT_MS);
    if (!same()) return false;
    const key = fromWire(them);
    if (!key) {
      refused(NO_PEER_KEY, name);
      return false;
    }
    if (await changedFor(press, name, key, them)) {
      refused(CHECK_CODE, undefined, show);
      return false;
    }
  } catch (err) {
    if (same()) refused(err instanceof ApiError && err.status === 404 ? NO_PEER_KEY : messageOf(err), name, show);
    return false;
  }
  const again = await toggleShield(name, true, press, show);
  if (again === 'nudge' && same()) refused(NO_PEER_KEY, name);
  return again === 'ok';
}

async function peerKeyFor(name: string): Promise<PublicKey | 'changed' | null> {
  const known = peerKeyOf(name);
  if (known) return known;
  const them = (await api.dmThread(name)).keys?.them;
  const key = them ? fromWire(them) : null;
  if (!key || key.userId !== them?.user_id) return null;
  if ((await pinKey(key)).pin !== 'changed') return key;
  tell(key);
  keepTold(key);
  return 'changed';
}

export async function shieldOff(name: string): Promise<string | null> {
  const same = accountStays();
  const signer = shieldSigner();
  if (!signer) return UNLOCK_FIRST;
  try {
    const them = await peerKeyFor(name);
    if (!them) return NO_PEER_KEY;
    if (them === 'changed') return CHECK_CODE;
    const { wire } = await sealDm(signer, them, controlInner('off'));
    if (!same()) return NOT_LOADED;
    const answer = await api.offDmShield(name, wire);
    if (!same()) return null;
    patchShield(name, { on: answer.on, by: answer.by, at: answer.at });
    if (answer.id !== null) await remember(name, answer.id, answer.at ?? Date.now(), wire.mid, null);
    return null;
  } catch (err) {
    if (!same()) return NOT_LOADED;
    const changed = err instanceof ApiError ? keysChangedOf(err.data) : null;
    if (changed) await takeKeys(name, changed);
    return changed ? TRY_AGAIN : messageOf(err);
  }
}

function keyMoved(name: string, userId: string) {
  stopNext.add(userId);
  if (peerKeyOf(name)) patchThread(name, { keysChanged: true });
}

async function markPeer(name: string, key: PublicKey): Promise<void> {
  const same = accountStays();
  const still = () => same() && shows(name, key);
  const pinned = still() && (await inTime(pinKey(key)).catch(() => null));
  const kept = pinned && still() && (await markVerified(key.userId, b64u.encode(key.kid), still).catch(() => false));
  if (!same()) return;
  if (!still()) {
    keyMoved(name, key.userId);
    return;
  }
  if (!kept) return;
  stopNext.delete(key.userId);
  tell(key);
  patchThread(name, { verified: true, keysChanged: false });
}

export async function verifyPeer(name: string, sure: boolean, them: ShieldKey): Promise<void> {
  const key = fromWire(them);
  if (!key || key.userId !== them.user_id) return;
  if (sure) {
    await markPeer(name, key);
    return;
  }
  const same = accountStays();
  await markVerified(key.userId, null, same).catch(() => undefined);
  if (same()) patchThread(name, { verified: false, ...(shows(name, key) ? { keysChanged: false } : {}) });
}

export async function checkPeerKey(name: string, them: ShieldKey | null) {
  if (!them) return;
  const key = fromWire(them);
  if (!key || key.userId !== them.user_id) {
    const keys = store.get(dmThreadsAtom)[name]?.keys;
    patchThread(name, { keys: { me: keys?.me ?? null, them: null } });
    return;
  }
  const same = accountStays();
  const pinned = await pinKey(key).catch(() => null);
  if (!pinned || !same() || !shows(name, key)) return;
  if (pinned.pin === 'changed') tell(key);
  patchThread(name, { verified: pinned.verified, ...(pinned.pin === 'changed' ? { keysChanged: true } : {}) });
}

function peerIdOf(name: string): string | null {
  return store.get(dmThreadsAtom)[name]?.keys?.them?.user_id || find(name)?.id || null;
}

function placeOf(name: string): string | null {
  const myId = store.get(myIdAtom);
  const peerId = peerIdOf(name);
  return myId && peerId ? dmPlace(myId, peerId) : null;
}

const keyCache = new Map<string, Promise<PublicKey | null>>();

class Unanswered extends Error {}

const unanswered = new Set<string>();
let round = 0;
let owed = false;
const keysAgain = askAgain(() => void askKeysAgain(), viewerSure);

function owe(err: unknown) {
  if (!owed) owed = keysAgain.missed(err);
}

function nextRound() {
  for (const kid of unanswered) keyCache.delete(kid);
  unanswered.clear();
  owed = false;
  return ++round;
}

function stopKeysAgain() {
  nextRound();
  keysAgain.stop();
}

store.sub(accountAtom, stopKeysAgain);
store.sub(shieldStateAtom, () => {
  if (store.get(shieldStateAtom) !== 'ready') stopKeysAgain();
});
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) keysAgain.returned();
});

async function askKeysAgain() {
  const mine = nextRound();
  keysAgain.asking();
  const threads = Object.entries(store.get(dmThreadsAtom)).filter(([, t]) => t.lines.some((l) => shut(l) || l.reply?.waiting));
  const lasts = store.get(dmsAtom).flatMap(({ name, last }) => (last && shut(last) ? [openLast(name, last)] : []));
  await Promise.all([...threads.map(([name]) => openThread(name)), ...lasts, openHits()]).catch((err: unknown) => {
    if (mine === round) owe(err);
  });
  if (mine === round && !owed) stopKeysAgain();
}

export const forgetKeys = () => {
  stopKeysAgain();
  keyCache.clear();
  checkedKeys.clear();
  stopNext.clear();
};

function senderKeyFor(name: string) {
  return (kid: string): Promise<PublicKey | null> => {
    const signer = shieldSigner();
    if (signer && b64u.encode(signer.kid) === kid)
      return Promise.resolve({ userId: signer.userId, kid: signer.kid, x25519: signer.xpk, ed25519: signer.edpk, bindingSig: new Uint8Array(64), createdMs: 0 });
    const them = store.get(dmThreadsAtom)[name]?.keys?.them;
    const known = keyCache.get(kid);
    if (known && !(them?.kid === kid && unanswered.delete(kid))) return known;
    const got: Promise<PublicKey | null> = (them?.kid === kid ? Promise.resolve(them) : api.shieldKeyHistory(kid)).then(fromWire).catch((err: unknown) => {
      const mine = keyCache.get(kid) === got;
      if (mine && mayRecover(err) && store.get(shieldStateAtom) === 'ready') {
        unanswered.add(kid);
        owe(err);
      } else if (mine) keyCache.delete(kid);
      if (mayRecover(err)) throw new Unanswered();
      return null;
    });
    keyCache.set(kid, got);
    return got;
  };
}

type Quotable = Pick<Inner, 'text' | 'images' | 'video' | 'audio'>;

const quoteFrom = (id: number, from: string, { text, images, video, audio }: Quotable): DmReply => ({
  id,
  from,
  text: text.slice(0, QUOTE_CHARS),
  images: images.length,
  video: !!video?.poster,
  audio: !!audio
});

async function quoteIn(name: string, line: DmLine, keep: boolean): Promise<DmReply> {
  const { id, from } = line;
  if (!line.sealed || line.lock === 'ok') return { id, from, text: line.text.slice(0, QUOTE_CHARS), images: line.images.length, video: !!line.video, audio: !!line.audio };
  const read = await readInner(name, line, keep).catch((err: unknown) => {
    if (err instanceof Unanswered) throw err;
    return null;
  });
  return read && 'inner' in read && read.inner ? quoteFrom(id, from, read.inner) : { id, from };
}

function stretchOf(name: string): [number, number] | null {
  const thread = store.get(dmThreadsAtom)[name];
  if (!thread?.loaded || thread.seam !== undefined) return null;
  const from = thread.start ? 0 : thread.lines[0]?.id;
  return from === undefined ? null : [from, thread.missed ? (thread.lines.at(-1)?.id ?? 0) : Number.MAX_SAFE_INTEGER];
}

function missingIn(name: string, id: number): boolean {
  const [from, to] = stretchOf(name) ?? [1, 0];
  return id >= from && id <= to && !lineIn(name, id);
}

async function quoteOf(name: string, id: number): Promise<DmReply> {
  const there = lineIn(name, id);
  if (there) {
    const quote = await quoteIn(name, there, true);
    return lineIn(name, id) ? quote : { id, gone: true };
  }
  const place = placeOf(name);
  const cache = shieldCacheKey();
  const hit = place && cache ? await cacheGet(cache, place, id).catch(() => null) : null;
  const missing = missingIn(name, id);
  if (hit && !missing) return quoteFrom(id, hit.from === store.get(myIdAtom) ? (store.get(meAtom) ?? '') : name, hit.inner);
  return missing && !hit ? { id, gone: true } : { id, waiting: true };
}

const orLater = (quote: Promise<DmReply>) =>
  quote.catch((err: unknown) => {
    if (err instanceof Unanswered) return null;
    throw err;
  });

async function shownOf(name: string, inner: Inner, from: string): Promise<Partial<DmLine>> {
  return {
    text: inner.text,
    ...(inner.mentions.length > 0 ? { mentions: inner.mentions } : {}),
    reply: inner.reply && typeof inner.reply.id === 'number' ? ((await orLater(quoteOf(name, inner.reply.id))) ?? { id: inner.reply.id, waiting: true }) : null,
    ...mediaOf(inner, placeOf(name), from)
  };
}

function withoutHiddenCard(line: DmLine, shown: Partial<DmLine>): Partial<DmLine> {
  if (!line.embedHidden || !shown.embed) return shown;
  const rest = { ...shown };
  delete rest.embed;
  return rest;
}

const unlessLocked = (shown: Partial<DmLine>): Partial<DmLine> => (store.get(shieldStateAtom) === 'ready' ? shown : { lock: 'locked' });

async function openLine(name: string, line: DmLine): Promise<Partial<DmLine> | null> {
  const shown = await readLine(name, line).catch((err: unknown) => ({ lock: err instanceof Unanswered ? ('pending' as const) : ('bad' as const) }));
  return shown && unlessLocked(shown);
}

type Read = { lock: SealedState } | { inner: Inner | null; from: string; skew: boolean };

async function readInner(name: string, line: DmLine, keep = true): Promise<Read | null> {
  if (!line.sealed) return null;
  const still = noWipeSince();
  const me = store.get(meAtom);
  const myId = store.get(myIdAtom);
  const signer = shieldSigner();
  const cache = shieldCacheKey();
  if (!signer || !cache || !myId) return { lock: 'locked' };
  const peerId = peerIdOf(name);
  if (!peerId) return null;
  const place = dmPlace(myId, peerId);
  const from = line.from === me ? myId : peerId;
  const mid = (line.sealed as { mid?: unknown }).mid;
  if (!line.notice) {
    const hit = await cacheGet(cache, place, line.id).catch(() => null);
    if (hit && hit.mid === mid && hit.from === from) {
      sawKept(from, hit.mid, line.id, still);
      return { inner: hit.inner, from, skew: false };
    }
  }
  const opened = await openEnvelope(line.sealed, { me: signer, thread: [myId, peerId], rowFrom: from, senderKey: senderKeyFor(name) });
  if (opened.state !== 'ok') return { lock: opened.state };
  const book = await seenBook(opened.from);
  const seen = seenCheck(book, opened.mid, line.id);
  if (seen === 'swapped') patchThread(name, { flagged: true });
  if (seen === 'swapped' || seen === 'replay') return { lock: 'bad' };
  if (seen === 'new') addSeen(opened.from, book, opened.mid, line.id, still);
  const skew = Math.abs(opened.ts - line.at) > SKEW_MS;
  if (line.notice) {
    const want = line.notice === 'shield_on' ? 'on' : 'off';
    return opened.inner.kind === 'control' && opened.inner.control?.shield === want ? { inner: null, from, skew } : { lock: 'bad' };
  }
  if (opened.inner.kind !== 'text') return { lock: 'bad' };
  if (keep) await cachePut(cache, place, { id: line.id, from, at: line.at, mid: opened.mid, inner: opened.inner }, still).catch(() => undefined);
  return { inner: opened.inner, from, skew };
}

async function readLine(name: string, line: DmLine): Promise<Partial<DmLine> | null> {
  const read = await readInner(name, line);
  if (!read || 'lock' in read) return read;
  const { inner, from, skew } = read;
  return { ...(inner ? withoutHiddenCard(line, await shownOf(name, inner, from)) : {}), lock: 'ok', ...(skew ? { skew } : {}) };
}

const stillWaits = (line: DmLine, shown: Partial<DmLine>) => shown.lock === 'pending' && line.lock !== 'locked';

const lastShown = (last: DmLine, { sealed }: DmLine, shown: Partial<DmLine>): DmLine => (stillWaits(last, shown) ? last : { ...last, ...shown, ...(shown.lock === 'ok' ? { sealed } : {}) });

export async function openLast(name: string, line: DmLine) {
  const shown = await openLine(name, line);
  if (!shown) return;
  store.set(
    dmsAtom,
    store.get(dmsAtom).map((d) => (d.name === name && d.last?.id === line.id ? { ...d, last: lastShown(d.last, line, shown) } : d))
  );
}

function patchOpened(name: string, id: number, shown: Partial<DmLine>) {
  const { text = '', mentions, lock } = shown;
  const words = { text, lock, ...(mentions ? { mentions } : {}) };
  patchLine(name, id, (l) => (stillWaits(l, shown) ? l : { ...l, ...(l.sealed === true && (l.lock === 'locked' || l.lock === 'pending') ? words : shown) }));
}

const shut = (line: DmLine) => !!line.sealed && (line.lock === 'pending' || (store.get(shieldStateAtom) === 'ready' && line.lock === 'locked'));

const lineIn = (name: string, id: number) => store.get(dmThreadsAtom)[name]?.lines.find((l) => l.id === id);

async function pageWith(name: string, id: number, page: DmLine[]): Promise<DmLine[]> {
  const holds = page.length > 0 && page[0]!.id <= id && id <= page.at(-1)!.id;
  return holds ? page : (await api.dmThread(name, id + 1)).lines.map(lineOf);
}

const waitingIn = (name: string) => (store.get(dmThreadsAtom)[name]?.lines ?? []).filter((l) => l.reply?.waiting);

const filling = new Map<string, Signer>();

async function fillQuotes(name: string): Promise<void> {
  const signer = shieldSigner();
  if (!signer || filling.get(name) === signer) return;
  filling.set(name, signer);
  let page: DmLine[] = [];
  const later = new Map<number, number>();
  try {
    for (;;) {
      const id = waitingIn(name)
        .map((l) => l.reply!.id)
        .filter((one) => later.get(one) !== round)
        .reduce((top, one) => Math.max(top, one), -1);
      if (id < 0) return;
      let quote = await orLater(quoteOf(name, id));
      if (quote?.waiting) {
        page = await pageWith(name, id, page);
        if (shieldSigner() !== signer) return;
        const line = page.find((l) => l.id === id);
        quote = line ? await orLater(quoteIn(name, line, false)) : { id, gone: true };
      }
      if (shieldSigner() !== signer) return;
      if (!quote) {
        later.set(id, round);
        continue;
      }
      for (const l of waitingIn(name)) if (l.reply!.id === id) patchLine(name, l.id, (now) => ({ ...now, reply: quote }));
    }
  } catch (err) {
    if (keysAgain.missing() && shieldSigner() === signer) owe(err);
  } finally {
    if (filling.get(name) === signer) filling.delete(name);
  }
}

const opening = new Set<string>();

export async function openThread(name: string): Promise<void> {
  const todo = (store.get(dmThreadsAtom)[name]?.lines ?? []).filter(shut).reverse();
  for (const line of todo) {
    const key = `${name}:${line.id}`;
    if (opening.has(key) || !lineIn(name, line.id)) continue;
    opening.add(key);
    try {
      const shown = await openLine(name, line);
      if (!shown) continue;
      patchOpened(name, line.id, shown);
      const dm = find(name);
      if (dm?.last?.id === line.id) store.set(dmsAtom, store.get(dmsAtom).map((d) => (d === dm ? { ...d, last: lastShown(dm.last!, line, shown) } : d)));
    } finally {
      opening.delete(key);
    }
  }
  await fillQuotes(name);
}

export async function openHits(): Promise<void> {
  const found = store.get(dmResultsAtom);
  if (!found) return;
  const { name } = found;
  let page: DmLine[] = [];
  for (const { id, lock } of found.lines) {
    if ((lock !== 'locked' && lock !== 'pending') || lineIn(name, id)) continue;
    page = await pageWith(name, id, page);
    if (store.get(dmResultsAtom)?.name !== name) return;
    const line = page.find((l) => l.id === id);
    const shown = line && (await openLine(name, line));
    if (shown) patchOpened(name, id, shown);
  }
}

export async function searchHere(name: string, q: string): Promise<DmLine[]> {
  const cache = shieldCacheKey();
  const place = placeOf(name);
  if (!cache || !place) return [];
  const parsed = parseLocalSearch(q);
  if ('error' in parsed) return [];
  const myId = store.get(myIdAtom);
  const me = store.get(meAtom) ?? '';
  const all = await cacheAll(cache, place).catch(() => []);
  const entries = all.map((c) => ({ id: c.id, from: c.from === myId ? me : name, at: c.at, text: c.inner.text, images: c.inner.images.length, video: !!c.inner.video, mentions: c.inner.mentions }));
  return searchLocal(entries, parsed.search).map((e) => ({
    id: e.id,
    from: e.from,
    at: e.at,
    text: e.text,
    images: [],
    sealed: true,
    lock: 'ok' as const,
    ...(e.mentions.length > 0 ? { mentions: e.mentions } : {})
  }));
}

export function forgetLine(name: string, id: number) {
  const place = placeOf(name);
  if (place) void cacheDel(place, id).catch(() => undefined);
}

export async function goneLines(name: string, only?: number): Promise<number[]> {
  const still = noWipeSince();
  const signer = shieldSigner();
  const place = placeOf(name);
  const peerId = peerIdOf(name);
  const stretch = only === undefined ? stretchOf(name) : ([only, Number.MAX_SAFE_INTEGER] as const);
  if (!signer || !place || !stretch) return [];
  const kept = await cacheIds(place, ...stretch);
  const mine = b64u.encode(signer.kid);
  const shared = kept.some((id) => lineIn(name, id));
  const gone: number[] = [];
  let there = new Set<number>();
  let low = Infinity;
  for (const id of kept.filter((one) => (only === undefined ? missingIn(name, one) : one === only && !lineIn(name, one))).reverse()) {
    if (id < low) {
      const page = await api.dmThread(name, id + 1, true).catch(() => null);
      if (!still() || placeOf(name) !== place) return [];
      const them = page?.keys?.them;
      if (page?.keys?.me !== mine || (them ? them.user_id !== peerId : !shared)) break;
      there = new Set(page.lines.map((l) => l.id));
      low = page.lines[0]?.id ?? 0;
    }
    if (!there.has(id)) gone.push(id);
  }
  return gone;
}
