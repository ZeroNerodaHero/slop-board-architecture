import { atom } from 'jotai';

import { type GroupRoom, type GroupShield, inTime, messageOf } from '@/infra/api';
import { meAtom, sameAccount } from '@/infra/atoms/auth-atoms';
import { type ChatLine, type ChatRoom, type SealedPage, type SealHooks, serverChat } from '@/infra/atoms/chat-atoms';
import { reloadRoom, roomAtom } from '@/infra/atoms/room-atoms';
import { askUnlockOnOpen, forgetUnlockAsk, shieldConfigAtom, shieldLocksAtom, shieldStateAtom } from '@/infra/atoms/shield-state';
import { type GroupHold, sealHoldOf } from '@/infra/composer-state';
import { onEvents } from '@/infra/events';
import type { GroupChange } from '@/infra/frames';
import { Overtaken, press, Unknown } from '@/infra/press';
import { tellEnd } from '@/infra/refusal-told';
import { noWipeSince } from '@/infra/shield/db';
import { groupApi, type SealedLine } from '@/infra/shield/group-api';
import { forgetLines, keepOnlyChannels, keptLines, linesPlace } from '@/infra/shield/group-kept';
import { store } from '@/infra/store';
import { reacted, reactionsOf } from '@/shared-components/reaction-list';

export type GroupKeysState = 'loading' | 'ready' | 'bad' | 'awaiting' | 'locked';
export type GroupKeys = { group: string; state: GroupKeysState; stuck: boolean };

export const groupKeysAtom = atom<GroupKeys | null>(null);
export const joinTickAtom = atom(0);
export const shieldGroupsOnAtom = atom((get) => {
  const config = get(shieldConfigAtom);
  return !!config?.enabled.groups && config.allowed && get(shieldStateAtom) === 'ready';
});

let cryptoLoad: Promise<typeof import('@/infra/shield/group-crypto')> | null = null;
export const groupCrypto = () =>
  (cryptoLoad ??= import('@/infra/shield/group-crypto').catch((err: unknown) => {
    cryptoLoad = null;
    throw err;
  }));
let mediaLoad: Promise<typeof import('@/infra/shield/media')> | null = null;
const mediaMod = () =>
  (mediaLoad ??= import('@/infra/shield/media').catch((err: unknown) => {
    mediaLoad = null;
    throw err;
  }));

const PAGE = 50;
const STUCK_MS = 10_000;
const ASKS_REST_MS = 1_000;

type Query = Parameters<typeof groupApi.lines>[2];
type Page = Awaited<ReturnType<typeof groupApi.lines>>;

let current: string | null = null;
let channelsTidied = '';
let loaded = new Map<string, object>();
let unlooked: (() => void)[] = [];
let unsubs: (() => void)[] = [];
let stuckTimer: ReturnType<typeof setTimeout> | null = null;

export const isSealedLine = (x: unknown): x is SealedLine =>
  !!x &&
  typeof x === 'object' &&
  typeof (x as SealedLine).id === 'string' &&
  /^s\d+$/.test((x as SealedLine).id) &&
  ((x as SealedLine).from_id === null || typeof (x as SealedLine).from_id === 'string');

export function lineOf(s: SealedLine): ChatLine {
  return {
    id: s.id,
    from: s.from,
    fromId: s.from_id ?? undefined,
    text: '',
    verified: !!s.verified,
    groups: Array.isArray(s.groups) ? s.groups : [],
    avatar: typeof s.avatar === 'number' ? s.avatar : null,
    oauth_verified: s.oauth_verified,
    has_page: s.has_page ?? undefined,
    at: s.at,
    images: [],
    channel: s.channel,
    reactions: reactionsOf(s.reactions),
    sealed: s.sealed,
    lock: 'pending',
    embedHidden: !!s.embed_hidden
  };
}

export function setGroupKeys(group: string, state: GroupKeysState) {
  if (current !== group) return;
  const was = store.get(groupKeysAtom);
  store.set(groupKeysAtom, { group, state, stuck: was?.group === group ? was.stuck : false });
}

const chatOf = (): ChatRoom | null => (current ? serverChat(current) : null);

function holdOf(): GroupHold | null {
  const keys = store.get(groupKeysAtom);
  const shield = store.get(roomAtom)?.shield;
  if (!keys || !shield) return null;
  const state = store.get(shieldStateAtom);
  if (state !== 'ready') return state === 'off' ? 'setup' : state === 'locked' ? 'unlock' : 'unsupported';
  if (keys.state === 'loading') return 'loading';
  if (keys.state === 'bad') return 'bad';
  if (keys.state === 'awaiting' || keys.state === 'locked') return 'awaiting';
  if (shield.rotate_since != null) return keys.stuck ? 'stuck' : 'rotating';
  return null;
}

function showHold() {
  const chat = chatOf();
  if (!chat) return;
  const kind = holdOf();
  if (store.get(chat.sealHoldAtom)?.kind !== (kind ?? undefined)) store.set(chat.sealHoldAtom, sealHoldOf(kind));
  if (kind === 'unlock' && current) askUnlockOnOpen(`group:${current}`);
}

function watchStuck(shield: GroupShield | null | undefined) {
  if (!current) return;
  const keys = store.get(groupKeysAtom);
  if (!shield || shield.rotate_since == null) {
    if (stuckTimer) clearTimeout(stuckTimer);
    stuckTimer = null;
    if (keys?.stuck) store.set(groupKeysAtom, { ...keys, stuck: false });
    return;
  }
  if (stuckTimer || keys?.stuck) return;
  const group = current;
  stuckTimer = setTimeout(() => {
    stuckTimer = null;
    const now = store.get(groupKeysAtom);
    if (current === group && now && store.get(roomAtom)?.shield?.rotate_since != null) store.set(groupKeysAtom, { ...now, stuck: true });
  }, STUCK_MS);
}

function mediaPlace(group: string) {
  return `group:${group}`;
}

const pageOf = ({ lines, next }: { lines: SealedLine[]; next: string | null }): SealedPage => ({ lines: lines.filter(isSealedLine).map(lineOf), next });

const rowOf = (id: string) => Number(id.slice(1));

function linesPlaceOf(group: string, channel: string): string | null {
  const room = store.get(roomAtom);
  const cid = room?.channels?.find((c) => c.name === channel)?.uid;
  return room?.name === group && room.shield && cid ? linesPlace(room.shield.id, cid) : null;
}

function forgetLine(group: string, channel: string, id: string) {
  const place = linesPlaceOf(group, channel);
  if (place) void forgetLines(place, [rowOf(id)]).catch(() => undefined);
}

function coveredBy({ before, after, around, limit }: Query, { lines, next }: Page): [number, number] {
  const rows = lines.map(({ id }) => rowOf(id));
  const [first, last] = [rows[0] ?? Infinity, rows.at(-1) ?? 0];
  const newer = after ? rows.length : around ? rows.filter((row) => row > rowOf(around)).length : 0;
  const cut = !!(after || around) && newer >= (after ? limit : limit - Math.max(1, Math.floor(limit / 2)));
  return [after ? rowOf(after) + 1 : next === null ? 0 : first, before ? rowOf(before) - 1 : cut ? last : Number.MAX_SAFE_INTEGER];
}

async function dropMissing(group: string, channel: string, query: Query, page: Page): Promise<void> {
  const place = linesPlaceOf(group, channel);
  if (!place) return;
  const still = noWipeSince();
  const missingIn = (rows: number[], { lines }: Page) => {
    const there = new Set(lines.map(({ id }) => rowOf(id)));
    return rows.filter((row) => !there.has(row));
  };
  const [from, to] = coveredBy(query, page);
  if (from > to) return;
  for (let missing = missingIn(await keptLines(place, from, to), page); missing.length > 0; ) {
    const asked = { before: `s${missing.at(-1)! + 1}`, limit: PAGE };
    const now = await groupApi.lines(group, channel, asked);
    if (!still() || linesPlaceOf(group, channel) !== place) return;
    const [low] = coveredBy(asked, now);
    const gone = missingIn(missing, now).filter((row) => row >= low);
    await forgetLines(place, gone);
    const left = missing.filter((row) => row < low);
    if (left.length === missing.length) return;
    missing = left;
  }
}

async function linesOf(group: string, channel: string, query: Query): Promise<Page> {
  const page = await groupApi.lines(group, channel, query);
  const look = () => void dropMissing(group, channel, query, page).catch(() => undefined);
  if (store.get(shieldStateAtom) === 'ready') look();
  else unlooked.push(look);
  return page;
}

function lookNow() {
  if (store.get(shieldStateAtom) === 'ready') for (const look of unlooked.splice(0)) look();
}

function tidyChannels() {
  const room = store.get(roomAtom);
  const uids = room?.channels?.map((c) => c.uid) ?? [];
  if (!room?.shield || room.name !== current || store.get(shieldStateAtom) !== 'ready' || uids.length === 0 || !uids.every((uid) => uid !== undefined)) return;
  const now = `${room.shield.id} ${[...uids].sort().join()}`;
  if (now === channelsTidied) return;
  channelsTidied = now;
  void keepOnlyChannels(room.shield.id, new Set(uids), noWipeSince()).catch(() => undefined);
}

function hooksFor(group: string): SealHooks {
  const chat = serverChat(group);
  return {
    send: (channel, text, reply, taken, key, as) =>
      groupCrypto()
        .then((m) => m.send(group, channel, text, reply, taken, key, as))
        .catch((err: unknown) => messageOf(err)),
    older: (channel, before) => linesOf(group, channel, { before, limit: PAGE }).then(pageOf),
    newest: (channel) => linesOf(group, channel, { limit: PAGE }).then(pageOf),
    newer: (channel, after) => linesOf(group, channel, { after, limit: PAGE }).then((page) => pageOf(page).lines),
    around: (channel, id) => linesOf(group, channel, { around: id, limit: PAGE }).then(pageOf),
    open: (lines) => void openLines(group, lines, true),
    gone: (channel, id) => forgetLine(group, channel, id),
    react: (channel, line, emoji, on, as) => {
      const same = sameAccount();
      const now = chat.nameNowOf(channel);
      const { seal } = chat;
      const doing = on ? 'added' : 'removed';
      press<{ reactions?: unknown }>({
        at: [group, 'reaction', channel, line.id, emoji],
        wants: on,
        doing,
        tries: on ? 'add reaction' : 'remove reaction',
        send: () => groupApi.react(group, channel, line.id, emoji, on, as),
        look: async () => {
          const held = await chat.lineNow(now(), line.id, seal);
          return !held || !!held.reactions?.some((r) => r.emoji === emoji && reacted(r, as)) === on ? (held ?? {}) : null;
        }
      }).then(
        (r) => {
          if (same()) chat.patchLine(now(), line.id, (l) => ({ ...l, reactions: reactionsOf(r.reactions) }));
        },
        (err: unknown) => {
          if (same()) tellEnd(group, doing, 'reaction', err, (why) => chat.showNotice(why));
        }
      );
    },
    renew: (channel) => {
      loaded.delete(channel);
      const there = store.get(roomAtom)?.channels?.some((c) => c.name === channel);
      if (there && channel === store.get(chat.channelAtom)) void loadChannel(group, channel);
    },
    sealing: () => {
      if (!store.get(shieldConfigAtom)?.enabled.media) return null;
      const place = mediaPlace(group);
      return {
        picture: (file, onProgress, stop) => mediaMod().then((m) => m.sealPicture(file, place, onProgress, stop)),
        video: (file, onProgress, gone, stop) => mediaMod().then((m) => m.sealVideo(file, place, onProgress, gone, stop)),
        voice: (blob, durationMs, peaks, onProgress, stop) => mediaMod().then((m) => m.sealVoice(blob, durationMs, peaks, place, onProgress, stop))
      };
    }
  };
}

export function openLines(group: string, lines: ChatLine[], page = false): Promise<void> {
  if (lines.length === 0) return Promise.resolve();
  return groupCrypto()
    .then((m) => m.openLines(group, lines, page))
    .catch(() => undefined);
}

export function openShown(group: string) {
  if (current !== group) return;
  const lines = store.get(serverChat(group).linesAtom).filter((l) => l.sealed && l.lock !== 'ok' && l.lock !== 'bad' && l.lock !== 'update');
  void openLines(group, lines);
}

async function loadChannel(group: string, channel: string) {
  if (!channel || loaded.has(channel)) return;
  const ask = {};
  loaded.set(channel, ask);
  const late = serverChat(group).late.open();
  try {
    const page = await linesOf(group, channel, { limit: PAGE });
    if (current !== group || loaded.get(channel) !== ask) return;
    const lines = late.redo(page.lines.filter(isSealedLine).map(lineOf), channel);
    serverChat(group).putSealed(channel, lines, page.next);
    void openLines(group, lines, true);
  } catch {
    if (loaded.get(channel) === ask) loaded.delete(channel);
  } finally {
    late.close();
  }
}

function enter(room: GroupRoom) {
  const group = room.name;
  current = group;
  loaded = new Map();
  const chat = serverChat(group);
  chat.seal = hooksFor(group);
  store.set(chat.sealedAtom, true);
  store.set(groupKeysAtom, { group, state: 'loading', stuck: false });
  unsubs = [
    store.sub(chat.channelAtom, () => {
      void loadChannel(group, store.get(chat.channelAtom));
      openShown(group);
    }),
    store.sub(groupKeysAtom, showHold),
    store.sub(shieldStateAtom, () => {
      showHold();
      tidyChannels();
      lookNow();
      if (store.get(shieldStateAtom) === 'ready') void groupCrypto().then((m) => m.load(group));
    })
  ];
  void loadChannel(group, store.get(chat.channelAtom));
  showHold();
  watchStuck(room.shield);
  void groupCrypto().then((m) => m.load(group));
}

function leave() {
  const group = current;
  if (!group) return;
  for (const off of unsubs) off();
  unsubs = [];
  if (stuckTimer) clearTimeout(stuckTimer);
  stuckTimer = null;
  const chat = serverChat(group);
  chat.seal = null;
  store.set(chat.sealedAtom, false);
  store.set(chat.sealHoldAtom, null);
  forgetUnlockAsk(`group:${group}`);
  current = null;
  channelsTidied = '';
  unlooked = [];
  store.set(groupKeysAtom, null);
  void cryptoLoad?.then((m) => m.close());
}

function sync() {
  const room = store.get(roomAtom);
  const shield = room?.mine && room.shield ? room.shield : null;
  if (!room || !shield) {
    leave();
    return;
  }
  if (current !== room.name) {
    leave();
    enter(room);
    tidyChannels();
    return;
  }
  watchStuck(shield);
  showHold();
  tidyChannels();
}

const REASONS = ['remove', 'leave', 'ban', 'manual', 'keys-reset'];

function onFact(group: string, change: GroupChange) {
  const chat = serverChat(group);
  const me = store.get(meAtom);
  switch (change.what) {
    case 'sealed': {
      if (!isSealedLine(change.line)) return;
      const line = lineOf(change.line);
      chat.addSealed(change.channel, line);
      void openLines(group, [line]);
      return;
    }
    case 'sealed_delete':
      chat.removeLine(change.id, change.channel);
      forgetLine(group, change.channel, change.id);
      return;
    case 'sealed_react':
      chat.applyReact(change.channel, change.id, change.emoji, change.who, change.on);
      return;
    case 'sealed_embed':
      chat.hearLine(change.channel, change.id, (l) => ({ ...l, embedHidden: change.hidden, embed: change.hidden ? null : l.embed }));
      return;
    case 'epoch':
      void groupCrypto().then((m) => m.load(group, true));
      return;
    case 'rotate': {
      const reason = REASONS.includes(change.reason) ? change.reason : 'remove';
      void groupCrypto().then((m) => m.rotateSoon(group, reason));
      return;
    }
    case 'wrapped':
      if (me && change.who.includes(me)) void groupCrypto().then((m) => m.load(group));
      return;
    case 'join_handled':
      if (change.approved) void groupCrypto().then((m) => m.wrapPendingSoon(group));
      return;
    case 'keys_pending':
    case 'joined':
      void groupCrypto().then((m) => m.wrapPendingSoon(group));
      return;
    default:
      return;
  }
}

store.sub(shieldLocksAtom, () => {
  const group = current;
  if (!group) return;
  setGroupKeys(group, 'locked');
  void cryptoLoad?.then((m) => {
    if (store.get(shieldStateAtom) !== 'ready') m.close();
  });
});

store.sub(roomAtom, sync);
sync();

let asksRest: ReturnType<typeof setTimeout> | null = null;
let asksMoved = false;

function askJoinsAgain() {
  asksMoved = asksRest !== null;
  if (asksMoved) return;
  store.set(joinTickAtom, store.get(joinTickAtom) + 1);
  asksRest = setTimeout(() => {
    asksRest = null;
    if (asksMoved) askJoinsAgain();
  }, ASKS_REST_MS);
}

onEvents((event) => {
  if (event.type === 'link' && event.phase === 'open') askJoinsAgain();
  if (event.type !== 'group') return;
  if ((event.what === 'join_request' || event.what === 'join_handled') && event.group === store.get(roomAtom)?.name) askJoinsAgain();
  if (!current || event.group !== current) return;
  onFact(current, event);
});

export function makePrivate(group: string, keepers: string[]): Promise<string | null> {
  return groupCrypto()
    .then((m) => m.flip(group, keepers))
    .then(async (error) => {
      if (!error) await inTime(reloadRoom).catch(() => undefined);
      return error;
    })
    .catch((err: unknown) => {
      if (err instanceof Unknown) throw err;
      return messageOf(err);
    });
}

export function approveJoin(group: string, name: string, kid: string | null): Promise<string | null> {
  return groupCrypto()
    .then((m) => m.approve(group, name, kid))
    .catch((err: unknown) => {
      if (err instanceof Overtaken || err instanceof Unknown) throw err;
      return messageOf(err);
    });
}
