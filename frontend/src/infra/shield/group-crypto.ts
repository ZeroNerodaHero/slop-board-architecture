import { api, ApiError, inTime, messageOf } from '@/infra/api';
import { NoAnswer } from '@/infra/ask-beside';
import { mayRecover, onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { type ChatLine, type ChatReply, serverChat } from '@/infra/atoms/chat-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { roomAtom } from '@/infra/atoms/room-atoms';
import { shieldPreviewsAtom } from '@/infra/atoms/settings-atoms';
import { shieldCacheKey, shieldSigner } from '@/infra/atoms/shield-atoms';
import { groupKeysAtom, isSealedLine, lineOf, openShown, setGroupKeys } from '@/infra/atoms/shield-group-atoms';
import { shieldConfigAtom, shieldLocksAtom, shieldStateAtom } from '@/infra/atoms/shield-state';
import type { Attached } from '@/infra/chat-attach';
import { codeFree } from '@/infra/code-text';
import { encodeEmotes, plainEmotes } from '@/infra/emotes';
import { firstLink, namesUnplayedVideo } from '@/infra/link-embed';
import { isWriterChanged } from '@/infra/page-account';
import { Unknown } from '@/infra/press';
import { type Bytes, b64u, random, sameBytes, utf8 } from '@/infra/shield/codec';
import { get, noWipeSince, put, within } from '@/infra/shield/db';
import { fitBlobs, mentionsOf, midOf, NO_MEDIA, seenCheck } from '@/infra/shield/dm-logic';
import { addSeen, cacheGet, type Cached, cachePutUnless, sawKept, seenBook } from '@/infra/shield/dm-store';
import { openGroup, sealGroup } from '@/infra/shield/envelope';
import { groupApi, type GroupShieldLoad } from '@/infra/shield/group-api';
import { checkGroup, epochOf, epochWire, wrapOf, wrapWire } from '@/infra/shield/group-check';
import { goneMark, isMarkedGone, lineKeyOf, linesPlace, nameGroup, noLeaveSince, wentGone } from '@/infra/shield/group-kept';
import { createEpoch, type Epoch, isForOtherKey, openWrap, type Reason, REASONS, wrapTo } from '@/infra/shield/group-keys';
import { type EmbedCard, type Inner, type MediaRef, textInner } from '@/infra/shield/inner';
import { fromWire, type PublicKey } from '@/infra/shield/keys';
import { noLockSince } from '@/infra/shield/lock-mark';
import { gcmOpen, gcmSeal, type Signer } from '@/infra/shield/primitives';
import { blobsOf, mediaOf } from '@/infra/shield/shown';
import { store } from '@/infra/store';
import { embedOf } from '@/shared-components/ChatEmbeds';

type Open = {
  group: string;
  sid: string;
  epochs: Epoch[];
  keys: Map<number, Bytes>;
  newest: number;
  names: Map<string, string>;
  book: Map<string, PublicKey>;
  keeper: boolean;
  opening: Map<string, Promise<void>>;
};

const SEALED_CHARS = 500;
const QUOTE_CHARS = 120;
const ROTATE_JITTER_MS = 3000;
const WRAP_JITTER_MS = 5000;
const RETRY_MS = 5000;
const RETRY_DOUBLINGS = 4;
const TRIES = 3;
const LOCKED = 'unlock private messages first';

let open: Open | null = null;
let current: string | null = null;
let gen = 0;
let rotateTimer: ReturnType<typeof setTimeout> | null = null;
let wrapTimer: ReturnType<typeof setTimeout> | null = null;
let lineTimer: ReturnType<typeof setTimeout> | null = null;
let lineTurns = 0;
let rotating = false;
let missed: { group: string; reason: string } | null = null;
const history = new Map<string, Promise<PublicKey | null>>();
const unheard = new Set<string>();

const jitter = (ms: number) => Math.floor(Math.random() * ms);
const placeOf = (sid: string) => `group:${sid}`;
const rowOf = (id: string) => Number(id.slice(1));
const staysHere = (group: string) => {
  const unwiped = noWipeSince();
  const inside = noLeaveSince(group);
  return () => unwiped() && inside();
};

async function keepLine(cache: CryptoKey, place: string, entry: Cached, still: () => boolean) {
  const key = lineKeyOf(place, entry.id);
  await cachePutUnless(cache, place, entry, goneMark(key), () => still() && !wentGone(key)).catch(() => undefined);
}

const wipeKeys = (keys: Map<number, Uint8Array>) => {
  for (const K of keys.values()) K.fill(0);
  keys.clear();
};

const inUse = new Set<Bytes>();
const wipeInUse = () => {
  for (const K of inUse) K.fill(0);
};
store.sub(shieldLocksAtom, wipeInUse);
onAccountLeft(wipeInUse);

async function holding<T>(K: Bytes, work: () => Promise<T>): Promise<T> {
  inUse.add(K);
  try {
    return await work();
  } finally {
    inUse.delete(K);
    K.fill(0);
  }
}

const stillAllowed = () => {
  const same = sameAccount();
  const unlocked = noLockSince();
  return () => same() && unlocked();
};

function selfKey(signer: Signer): PublicKey {
  return { userId: signer.userId, kid: signer.kid, x25519: signer.xpk, ed25519: signer.edpk, bindingSig: new Uint8Array(64), createdMs: 0 };
}

function keyFor(book: Map<string, PublicKey>, kid: string): Promise<PublicKey | null> {
  const signer = shieldSigner();
  if (signer && b64u.encode(signer.kid) === kid) return Promise.resolve(selfKey(signer));
  const known = book.get(kid);
  if (known) return Promise.resolve(known);
  let got = history.get(kid);
  if (!got) {
    got = api
      .shieldKeyHistory(kid)
      .then((w) => fromWire(w))
      .catch((err: unknown) => {
        history.delete(kid);
        if (mayRecover(err)) throw new NoAnswer();
        return null;
      });
    history.set(kid, got);
  }
  return got;
}

async function writerFor(book: Map<string, PublicKey>, kid: string): Promise<PublicKey | null> {
  if (unheard.has(kid)) throw new NoAnswer();
  try {
    return await keyFor(book, kid);
  } catch (err) {
    unheard.add(kid);
    throw err;
  }
}

const groupKeyId = (sid: string, n: number) => `${sid}:${String(n).padStart(10, '0')}`;
const groupKeyAad = (k: string) => utf8(`nodentity/shield/v1/groupkey:${k}`);

async function keepKey(cache: CryptoKey, sid: string, n: number, K: Uint8Array, still: () => boolean) {
  const k = groupKeyId(sid, n);
  if (await get('groupKeys', k).catch(() => null)) return;
  const iv = random(12);
  const ct = await gcmSeal(cache, iv, K, groupKeyAad(k));
  await put('groupKeys', k, { k, iv, ct }, still);
}

async function cachedKeys(cache: CryptoKey, sid: string): Promise<Map<number, Bytes>> {
  const out = new Map<number, Bytes>();
  const rows = await within<{ k: string; iv: Uint8Array; ct: Uint8Array }>('groupKeys', `${sid}:`, `${sid}:￿`).catch(() => []);
  for (const row of rows) {
    try {
      const K = await gcmOpen(cache, row.iv, row.ct, groupKeyAad(row.k));
      out.set(Number(row.k.slice(sid.length + 1)), K);
    } catch {
      continue;
    }
  }
  return out;
}

const keyedOf = (info: GroupShieldLoad, book: Map<string, PublicKey>) =>
  info.members.flatMap((m) => {
    const key = m.kid ? book.get(m.kid) : undefined;
    return key && key.userId === m.id ? [key] : [];
  });

async function bookOf(group: string): Promise<Map<string, PublicKey>> {
  const book = new Map<string, PublicKey>();
  for (const w of await groupApi.keys(group)) {
    const key = fromWire(w);
    if (key && key.userId === w.user_id) book.set(w.kid, key);
  }
  return book;
}

export function close() {
  gen++;
  current = null;
  if (open) wipeKeys(open.keys);
  open = null;
  if (rotateTimer) clearTimeout(rotateTimer);
  if (wrapTimer) clearTimeout(wrapTimer);
  rotateTimer = null;
  wrapTimer = null;
  linesHeard();
}

function linesHeard() {
  if (lineTimer) clearTimeout(lineTimer);
  lineTimer = null;
  lineTurns = 0;
  unheard.clear();
}

function linesLater(group: string) {
  if (lineTimer) return;
  lineTimer = setTimeout(
    () => {
      lineTimer = null;
      unheard.clear();
      openShown(group);
    },
    RETRY_MS * 2 ** Math.min(lineTurns++, RETRY_DOUBLINGS)
  );
}

const reload = (group: string, trying = false) => (current === group ? load(group, false, trying) : Promise.resolve());

export async function load(group: string, fresh = false, trying = false): Promise<void> {
  const mine = ++gen;
  const still = staysHere(group);
  current = group;
  const signer = shieldSigner();
  const cache = shieldCacheKey();
  if (!signer || !cache || store.get(shieldStateAtom) !== 'ready') {
    setGroupKeys(group, 'locked');
    lockShown(group);
    return;
  }
  if (store.get(groupKeysAtom)?.state !== 'ready') setGroupKeys(group, 'loading');
  const opened = new Map<number, Uint8Array>();
  const again = () => {
    wipeKeys(opened);
    if (mine === gen) setTimeout(() => mine === gen && void load(group, fresh), RETRY_MS);
  };
  let info: GroupShieldLoad;
  let book: Map<string, PublicKey>;
  try {
    [info, book] = await Promise.all([groupApi.shield(group), bookOf(group)]);
  } catch {
    return again();
  }
  if (mine !== gen) return;
  const sid = info.shield_id;
  const bad = (epochs: Epoch[] = []) => {
    wipeKeys(opened);
    if (mine !== gen) return;
    if (open) wipeKeys(open.keys);
    open = { group, sid, epochs, keys: new Map(), newest: info.epoch, names: namesOf(info), book, keeper: info.keeper, opening: new Map() };
    setGroupKeys(group, 'bad');
    openShown(group);
  };
  const epochs = info.epochs.map((w) => epochOf(sid, w));
  if (epochs.some((e) => e === null)) return bad();
  const valid = epochs as Epoch[];
  const creators = new Map<number, PublicKey | null>();
  try {
    for (const e of valid) creators.set(e.epoch, await keyFor(book, b64u.encode(e.creatorKid)));
    for (const wire of info.my_wraps) {
      const wrap = wrapOf(sid, wire);
      const wrapper = wrap ? await keyFor(book, wire.wrapper_kid) : null;
      if (!wrap || !wrapper) return bad(valid);
      if (!sameBytes(wrap.memberKid, signer.kid)) {
        if (!isForOtherKey(signer, wrap, wrapper, await keyFor(book, wire.recipient_kid), valid)) return bad(valid);
        continue;
      }
      const K = await openWrap(signer, wrap, wrapper);
      if (!K) return bad(valid);
      opened.set(wrap.epoch, K);
    }
  } catch (err) {
    if (err instanceof NoAnswer) return again();
    throw err;
  }
  for (const [n, K] of await cachedKeys(cache, sid)) if (!opened.has(n)) opened.set(n, K);
  const settled = info.rotate_since == null;
  const keyed = keyedOf(info, book).map((k) => k.userId);
  const checked = await checkGroup({
    shieldId: sid,
    epochs: valid,
    opened,
    creatorKey: (e) => creators.get(e.epoch) ?? null,
    members: settled && fresh ? keyed : null,
    roster: settled ? info.members.map((m) => m.id) : undefined
  });
  wipeKeys(opened);
  if (mine !== gen) {
    if (checked.state === 'ok') wipeKeys(checked.keys);
    return;
  }
  if (checked.state === 'bad') return bad(valid);
  if (open) wipeKeys(open.keys);
  const keys = checked.state === 'ok' ? checked.keys : new Map<number, Bytes>();
  open = { group, sid, epochs: valid, keys, newest: checked.newest, names: namesOf(info), book, keeper: info.keeper, opening: new Map() };
  void nameGroup(group, sid, still).catch(() => undefined);
  for (const [n, K] of keys) {
    const copy = Uint8Array.from(K);
    void keepKey(cache, sid, n, copy, still)
      .catch(() => undefined)
      .finally(() => copy.fill(0));
  }
  setGroupKeys(group, keys.has(checked.newest) ? 'ready' : 'awaiting');
  linesHeard();
  openShown(group);
  if (!settled && !trying) rotateSoon(group, 'remove');
  if (info.keeper && info.pending.length > 0) wrapPendingSoon(group);
}

function namesOf(info: GroupShieldLoad): Map<string, string> {
  return new Map(info.members.map((m) => [m.id, m.name]));
}

function lockShown(group: string) {
  const chat = serverChat(group);
  for (const line of store.get(chat.linesAtom)) if (line.sealed && line.lock !== 'ok') chat.patchLine(line.channel ?? null, line.id, (l) => ({ ...l, lock: 'locked' }));
}

function cidOf(channel: string | undefined): string | null {
  return (store.get(roomAtom)?.channels ?? []).find((c) => c.name === channel)?.uid ?? null;
}

async function quoteOf(group: string, channel: string | undefined, id: string): Promise<ChatReply | undefined> {
  const there = store.get(serverChat(group).linesAtom).find((l) => l.id === id);
  if (there && there.lock === 'ok') {
    return {
      id,
      from: there.from,
      text: [...there.text].slice(0, QUOTE_CHARS).join(''),
      avatar: there.avatar,
      images: there.images.length,
      video: !!there.video,
      audio: !!there.audio
    };
  }
  const o = open;
  const cache = shieldCacheKey();
  const cid = cidOf(channel);
  if (!o || !cache || !cid) return undefined;
  const place = linesPlace(o.sid, cid);
  const hit = await cacheGet(cache, place, rowOf(id)).catch(() => null);
  if (!hit) return (await isMarkedGone(lineKeyOf(place, rowOf(id))).catch(() => false)) ? { id, gone: true } : undefined;
  return { id, from: o.names.get(hit.from) ?? '', text: [...hit.inner.text].slice(0, QUOTE_CHARS).join(''), images: hit.inner.images.length };
}

async function shownOf(group: string, sid: string, line: ChatLine, inner: Inner, from: string): Promise<Partial<ChatLine>> {
  const reply = typeof inner.reply?.id === 'string' ? await quoteOf(group, line.channel, inner.reply.id) : undefined;
  const media = mediaOf(inner, placeOf(sid), from);
  if (line.embedHidden) delete media.embed;
  return { text: inner.text, mentions: inner.mentions.length > 0 ? inner.mentions : undefined, reply, ...media, lock: 'ok' };
}

async function openOne(group: string, o: Open, line: ChatLine): Promise<Partial<ChatLine>> {
  const still = noWipeSince();
  const stays = staysHere(group);
  const cache = shieldCacheKey();
  const from = line.fromId;
  const cid = cidOf(line.channel);
  if (!cache || !from || !cid) return { lock: 'bad' };
  const place = linesPlace(o.sid, cid);
  const row = rowOf(line.id);
  const mid = (line.sealed as { mid?: unknown }).mid;
  const seenKey = `g:${from}`;
  const hit = await cacheGet(cache, place, row).catch(() => null);
  if (hit && hit.mid === mid && hit.from === from) {
    sawKept(seenKey, hit.mid, row, still);
    return shownOf(group, o.sid, line, hit.inner, from);
  }
  const opened = await openGroup(line.sealed, {
    sid: o.sid,
    cid,
    rowFrom: from,
    senderKey: (kid) => writerFor(o.book, kid),
    epochKey: (n) => Promise.resolve(o.keys.get(n) ?? null)
  });
  if (opened.state !== 'ok') return { lock: opened.state };
  if (opened.inner.kind !== 'text') return { lock: 'bad' };
  const book = await seenBook(seenKey);
  const seen = seenCheck(book, opened.mid, row);
  if (seen === 'swapped' || seen === 'replay') return { lock: 'bad' };
  if (seen === 'new') addSeen(seenKey, book, opened.mid, row, still);
  await keepLine(cache, place, { id: row, from, at: line.at, mid: opened.mid, inner: opened.inner }, stays);
  return shownOf(group, o.sid, line, opened.inner, from);
}

const unlessLocked = (shown: Partial<ChatLine>): Partial<ChatLine> => (store.get(shieldStateAtom) === 'ready' ? shown : { lock: 'locked' });

function openShut(group: string, o: Open, line: ChatLine): Promise<void> {
  const going = o.opening.get(line.id);
  if (going) return going;
  const work = (async () => {
    await openQuoted(group, o, line).catch(() => undefined);
    const shown = unlessLocked(await openOne(group, o, line).catch((err: unknown): Partial<ChatLine> => ({ lock: err instanceof NoAnswer ? 'pending' : 'bad' })));
    if (open !== o) return;
    if (shown.lock === 'pending') linesLater(group);
    serverChat(group).patchLine(line.channel ?? null, line.id, (l) => {
      const next = { ...l, ...shown };
      if (next.lock !== 'locked' && next.lock !== 'pending') delete next.quotes;
      return next;
    });
  })().finally(() => o.opening.delete(line.id));
  o.opening.set(line.id, work);
  return work;
}

async function openQuoted(group: string, o: Open, { id, quotes, channel }: ChatLine): Promise<void> {
  if (!quotes || !channel || rowOf(quotes) >= rowOf(id)) return;
  const there = store.get(serverChat(group).linesAtom).find((l) => l.id === quotes);
  if (there?.lock === 'ok') return;
  if (there?.sealed) return openShut(group, o, there);
  const { lines } = await groupApi.lines(group, channel, { around: quotes, limit: 1 });
  const line = lines.filter(isSealedLine).map(lineOf).find((l) => l.id === quotes);
  if (line) await openOne(group, o, line);
}

async function openNow(group: string, line: ChatLine, page: boolean): Promise<boolean> {
  const chat = serverChat(group);
  const o = open;
  if (!o || o.group !== group) {
    if (store.get(shieldStateAtom) !== 'ready') chat.patchLine(line.channel ?? null, line.id, (l) => ({ ...l, lock: 'locked' }));
    return false;
  }
  if (store.get(groupKeysAtom)?.state === 'bad') {
    chat.patchLine(line.channel ?? null, line.id, (l) => ({ ...l, lock: 'bad' }));
    return false;
  }
  const isOpen = store.get(chat.linesAtom).some((l) => l.id === line.id && l.lock === 'ok');
  if (!isOpen && (page || !o.opening.has(line.id))) await openShut(group, o, line);
  return open === o || open?.group !== group || openNow(group, line, page);
}

export async function openLines(group: string, lines: ChatLine[], page = false): Promise<void> {
  const chat = serverChat(group);
  const there = new Set(lines.map((line) => rowOf(line.id)));
  const [first, last] = [Math.min(...there), Math.max(...there)];
  const markMissing = ({ id, channel }: ChatLine) => {
    const quoted = store.get(chat.linesAtom).find((l) => l.id === id)?.reply?.id;
    if (!page || !quoted || !channel) return;
    const row = rowOf(quoted);
    if (row >= first && row <= last && !there.has(row)) chat.markDeleted(channel, [quoted]);
  };
  for (const line of [...lines].reverse()) if (line.sealed && (await openNow(group, line, page))) markMissing(line);
}

async function cardFor(group: string, words: string): Promise<EmbedCard | null> {
  if (!store.get(shieldConfigAtom)?.enabled.unfurl || !store.get(shieldPreviewsAtom)) return null;
  const link = firstLink(codeFree(words));
  if (!link || embedOf(link) !== null || namesUnplayedVideo(link) || !link.startsWith('https:')) return null;
  return import('@/infra/shield/media').then((m) => m.unfurlCard(link, `group:${group}`)).catch(() => null);
}

export async function send(group: string, channel: string, text: string, reply: ChatLine | null, taken: Attached, key: string, as: string): Promise<string | null> {
  const signer = shieldSigner();
  if (!signer) return LOCKED;
  const cid = cidOf(channel);
  if (!cid) return 'update the app to chat here';
  if (taken.pictures.some((p) => !p.sealed) || (taken.video && !taken.video.sealed) || (taken.voice && !taken.voice.sealed)) return NO_MEDIA;
  const same = sameAccount();
  const still = staysHere(group);
  const words = encodeEmotes(text, group);
  if ([...plainEmotes(words)].length > SEALED_CHARS) return 'too long';
  const images = taken.pictures.map((p) => p.sealed as MediaRef);
  const video = (taken.video?.sealed ?? null) as Inner['video'];
  const audio = (taken.voice?.sealed ?? null) as Inner['audio'];
  if (!words && images.length === 0 && !video && !audio) return 'nothing to say';
  let embed = await cardFor(group, words);
  const fit = fitBlobs({ images: images.length, video: !!video, poster: !!video?.poster, audio: !!audio, preview: !!embed?.image });
  if (!fit) return 'too many files';
  if (embed?.image && !fit.preview) {
    embed = { ...embed };
    delete embed.image;
  }
  const mentions = mentionsOf(words);
  const inner = textInner(words, { mentions, reply: reply?.sealed ? { id: reply.id } : null, images, video, audio, embed });
  for (let tries = 0; tries < 2; tries++) {
    const o = open;
    if (!o || o.group !== group) return 'loading keys…';
    if (store.get(groupKeysAtom)?.state === 'bad') return 'group keys look wrong';
    if (store.get(roomAtom)?.shield?.rotate_since != null) return 'updating keys…';
    const K = o.keys.get(o.newest);
    if (!K) return 'awaiting keys';
    let wire;
    try {
      wire = (await sealGroup(signer, { sid: o.sid, cid, epoch: o.newest, K }, inner)).wire;
    } catch (err) {
      return messageOf(err);
    }
    try {
      const answer = await groupApi.send(group, channel, { sealed: wire, blobs: blobsOf(inner), mentions: mentions.slice(0, 20), as }, key);
      if (!isSealedLine(answer)) return null;
      const line = lineOf(answer);
      const cache = shieldCacheKey();
      if (cache) await keepLine(cache, linesPlace(o.sid, cid), { id: rowOf(line.id), from: signer.userId, at: line.at, mid: midOf(answer.sealed) ?? wire.mid, inner }, still);
      const shown = await shownOf(group, o.sid, line, inner, signer.userId);
      if (same()) serverChat(group).addSealed(channel, { ...line, ...unlessLocked(shown) });
      return null;
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409 || isWriterChanged(err.data)) return messageOf(err);
      if (err.message === 'updating keys') return 'updating keys…';
      await reload(group);
    }
  }
  return 'keys changed. send again';
}

export function rotateSoon(group: string, reason: string) {
  if (rotating) missed = { group, reason };
  if (rotateTimer || rotating) return;
  rotateTimer = setTimeout(() => {
    rotateTimer = null;
    void rotate(group, (REASONS as readonly string[]).includes(reason) && reason !== 'create' ? (reason as Reason) : 'remove');
  }, jitter(ROTATE_JITTER_MS));
}

async function rotate(group: string, reason: Reason): Promise<void> {
  const still = stillAllowed();
  const signer = shieldSigner();
  if (!signer || rotating) return;
  rotating = true;
  let wait: number | null = null;
  try {
    for (let tries = 0; tries < TRIES; tries++) {
      const o = open;
      if (!o || o.group !== group || store.get(roomAtom)?.shield?.rotate_since == null) return;
      const claim = await groupApi.claim(group);
      if (!claim.granted) {
        wait = claim.lease_ms + jitter(ROTATE_JITTER_MS);
        return;
      }
      const [info, book] = await Promise.all([groupApi.shield(group), bookOf(group)]);
      if (info.rotate_since == null) return;
      const held = o.keys.get(info.epoch);
      if (!held || open !== o) {
        await reload(group, still());
        continue;
      }
      if (!still()) return;
      const keyed = keyedOf(info, book);
      if (!keyed.some((k) => k.userId === signer.userId)) return;
      const n = info.epoch + 1;
      const prev = Uint8Array.from(held);
      const members = keyed.map((k) => k.userId);
      const { K, epoch } = await holding(prev, () => createEpoch(signer, info.shield_id, n, reason, members, prev));
      const done = await holding(K, async () => {
        if (!still()) return true;
        const wraps = [];
        for (const key of keyed) wraps.push(wrapWire(await wrapTo(signer, key, info.shield_id, n, K)));
        if (still()) await groupApi.epoch(group, { epoch: epochWire(epoch), wraps });
        return true;
      }).catch((err: unknown) => {
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        return false;
      });
      await reload(group, !done && still());
      if (done) return;
    }
  } catch {
    wait = RETRY_MS;
  } finally {
    rotating = false;
    const next = missed;
    missed = null;
    if (wait !== null && open?.group === group) {
      rotateTimer = setTimeout(() => {
        rotateTimer = null;
        void rotate(group, reason);
      }, wait);
    } else if (next && next.group === current) rotateSoon(next.group, next.reason);
  }
}

export function wrapPendingSoon(group: string) {
  if (wrapTimer || !open?.keeper) return;
  wrapTimer = setTimeout(() => {
    wrapTimer = null;
    void wrapPending(group).catch(() => undefined);
  }, jitter(WRAP_JITTER_MS));
}

async function wrapPending(group: string): Promise<void> {
  const still = stillAllowed();
  const signer = shieldSigner();
  const o = open;
  if (!signer || !o || o.group !== group || !o.keeper) return;
  const [info, book] = await Promise.all([groupApi.shield(group), bookOf(group)]);
  const held = o.keys.get(info.epoch);
  if (!held || info.pending.length === 0 || !still()) return;
  const K = Uint8Array.from(held);
  await holding(K, async () => {
    const wraps = [];
    for (const p of info.pending) {
      if (!p.kid) continue;
      const key = book.get(p.kid) ?? (await keyFor(book, p.kid).catch(() => null));
      if (!still()) return;
      if (!key || key.userId !== p.id) continue;
      wraps.push(wrapWire(await wrapTo(signer, key, info.shield_id, info.epoch, K)));
    }
    if (wraps.length === 0 || !still()) return;
    await groupApi.wraps(group, wraps).catch((err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
    });
  });
}

async function keyOfName(name: string): Promise<PublicKey | null> {
  const wire = await inTime(() => api.shieldKeysOf(name)).catch(() => null);
  const key = wire ? fromWire(wire) : null;
  return key && wire && key.userId === wire.user_id ? key : null;
}

export async function flip(group: string, keepers: string[]): Promise<string | null> {
  const signer = shieldSigner();
  const cache = shieldCacheKey();
  if (!signer || !cache) return LOCKED;
  const same = sameAccount();
  const still = stillAllowed();
  const kept = staysHere(group);
  const stopped = () => (same() ? LOCKED : null);
  const shieldId = crypto.randomUUID();
  const keyed = new Map<string, PublicKey>();
  for (const key of (await inTime(() => bookOf(group)).catch(() => new Map<string, PublicKey>())).values()) keyed.set(key.userId, key);
  keyed.set(signer.userId, selfKey(signer));
  for (let tries = 0; tries < TRIES; tries++) {
    let asked = false;
    try {
      const { K, epoch } = await createEpoch(signer, shieldId, 1, 'create', [...keyed.keys()], null);
      const sent = await holding(K, async () => {
        const wraps = [];
        for (const key of keyed.values()) wraps.push(wrapWire(await wrapTo(signer, key, shieldId, 1, K)));
        if (!still()) return false;
        asked = true;
        await presses.makePrivate(group, { shield_id: shieldId, epoch: epochWire(epoch), wraps, keepers: keepers.slice(0, 10) });
        await keepKey(cache, shieldId, 1, K, kept).catch(() => undefined);
        return true;
      });
      return sent ? null : stopped();
    } catch (err) {
      if (err instanceof Unknown) throw err;
      if (!asked && !still()) return stopped();
      if (!(err instanceof ApiError) || err.status !== 409) return messageOf(err);
      const data = (err.data ?? {}) as { missing?: unknown; extra?: unknown };
      const missing = Array.isArray(data.missing) ? data.missing.filter((n): n is string => typeof n === 'string') : [];
      const extra = Array.isArray(data.extra) ? data.extra.filter((n): n is string => typeof n === 'string') : [];
      if (missing.length === 0 && extra.length === 0) return messageOf(err);
      for (const id of extra) if (id !== signer.userId) keyed.delete(id);
      for (const name of missing) {
        const key = await keyOfName(name);
        if (!still()) return stopped();
        if (!key) return `${name}'s keys don't check out`;
        keyed.set(key.userId, key);
      }
    }
  }
  return 'members changed. try again';
}

export async function approve(group: string, name: string, kid: string | null): Promise<string | null> {
  if (!kid) {
    await presses.approve(group, name, []);
    return null;
  }
  const same = sameAccount();
  const still = stillAllowed();
  const signer = shieldSigner();
  const o = open;
  if (!signer || !o || o.group !== group) return LOCKED;
  const held = o.keys.get(o.newest);
  if (!held) return 'awaiting keys';
  const K = Uint8Array.from(held);
  return holding(K, async () => {
    const wire = await inTime(() => api.shieldKeysOf(name));
    if (!still()) return same() ? LOCKED : null;
    const key = fromWire(wire);
    if (!key || wire.kid !== kid || key.userId !== wire.user_id) return "their keys don't check out";
    const wrap = await wrapTo(signer, key, o.sid, o.newest, K).catch((err: unknown) => {
      if (still()) throw err;
      return null;
    });
    if (!wrap || !still()) return same() ? LOCKED : null;
    await presses.approve(group, name, [wrapWire(wrap)]);
    return null;
  });
}
