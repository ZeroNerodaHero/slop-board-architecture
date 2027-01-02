import { learnSlugs } from '@/infra/group-slugs';
import { atom } from 'jotai';
import { selectAtom } from 'jotai/utils';

import {
  api,
  ApiError,
  type Channel,
  channelChanged,
  type ChannelSeers,
  type Counted,
  type GroupLines,
  type GroupRole,
  type GroupRoom,
  isVoice,
  messageOf,
  type ChannelEdit,
  type SavedChannel,
  type SaveTurn,
  type SeersChange,
  type Server,
  statusOf,
  type Told
} from '@/infra/api';
import { askAgain, SLOW_MS } from '@/infra/ask-again';
import { accountAtom, mayRecover, meAtom, onOwnRename, sameAccount, untilViewerSure, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { paletteAtom } from '@/infra/atoms/settings-atoms';
import { type AskedAt, type ChatLine, findServerChat, keepChannelBook, linesAskedNow, serverChat, warmServerChat } from '@/infra/atoms/chat-atoms';
import { renameCallChannel } from '@/infra/atoms/voice-pip-atoms';
import { voiceCallAtom } from '@/infra/atoms/voice-state';
import { eventsPhaseAtom, holdPresence, onEvents, releasePresence, unwatchPresence, watchPresence } from '@/infra/events';
import { type GroupChange, groupTopic } from '@/infra/frames';
import type { Late } from '@/infra/late-changes';
import { lastLogin } from '@/infra/login-mark';
import { dropMark, hearPin, marksNow, pinPlace, pressMark, pressPin, renameMark, withMute, withOwnMarks } from '@/infra/own-marks';
import { ownSave, shownAsStored } from '@/infra/own-saves';
import { kept, looked, Overtaken, press } from '@/infra/press';
import { onPrefetch, prefetch, takePrefetched } from '@/infra/prefetch';
import {
  type ChannelRename,
  type EarlyChannel,
  isOutside,
  type MemberNews,
  type ModFact,
  type ModNews,
  missedRenames,
  isBeforeRead,
  isOlder,
  mustAsk,
  replayChanges,
  replayMembers,
  sortChannels,
  takeFreed,
  takenByAnother,
  waitsForName,
  withAbout,
  withGroupChange,
  isIts,
  seenOf,
  withSeq,
  withoutKept,
  withPin,
  withMemberNews,
  withModNews
} from '@/infra/room-changes';
import { sortMembers } from '@/infra/member-list';
import { listenTopic, rtFill } from '@/infra/rt/client';
import type { ServerWaits } from '@/infra/send-waits';
import { store } from '@/infra/store';
import { ensureContrast, fromHex, hex, isHex } from '@/infra/theme';
import { whileHidden } from '@/infra/while-hidden';

export const roomAtom = atom<GroupRoom | null>(null);
export const roomNameAtom = atom((get) => get(roomAtom)?.name);
export const roomErrorAtom = atom('');
export const roomGoneAtom = atom(false);
export const roomOwedAtom = atom((get) => {
  const room = get(roomAtom);
  const chat = room && findServerChat(room.name);
  return !!chat && get(chat.owedAtom).size > 0;
});
export const roomInDoubtAtom = atom(false);
export const linkReturnsAtom = atom(0);
export const memberNewsAtom = atom<MemberNews>(new Map());
export const modNewsAtom = atom<ModNews>(new Map());
export const missedReadsAtom = atom(0);
let missedFrom = Infinity;
export const revokedInvitesAtom = atom<ReadonlySet<string>>(new Set<string>());
export const channelRenamesAtom = atom<{ server: string; renames: ChannelRename[] } | null>(null);

export interface RoleColors {
  server: string | null;
  colors: ReadonlyMap<string, string>;
}

export function sameRoleColors(a: RoleColors, b: RoleColors): boolean {
  if (a.server !== b.server || a.colors.size !== b.colors.size) return false;
  for (const [name, color] of a.colors) if (b.colors.get(name) !== color) return false;
  return true;
}

const roleColorsFreshAtom = atom((get): RoleColors => {
  const room = get(roomAtom);
  const colors = new Map<string, string>();
  if (!room) return { server: null, colors };
  const page = get(paletteAtom).backgroundTertiary;
  for (const role of room.roles) {
    if (!isHex(role.color)) continue;
    const names = room.holders ? (room.holders[role.id] ?? []) : (room.roster ?? []).filter((m) => m.roles.some((r) => r.id === role.id)).map((m) => m.name);
    const fresh = names.filter((name) => !colors.has(name));
    if (!fresh.length) continue;
    const color = hex(ensureContrast(fromHex(role.color), page, 4.5));
    for (const name of fresh) colors.set(name, color);
  }
  return { server: room.name, colors };
});

export const roleColorsAtom = selectAtom(roleColorsFreshAtom, (colors) => colors, sameRoleColors);

export function rolesOf(room: GroupRoom, name: string): GroupRole[] {
  const held = room.holders ? null : (room.roster ?? []).find((m) => m.name === name);
  return room.roles.filter((role) => (room.holders ? (room.holders[role.id] ?? []).includes(name) : !!held?.roles.some((r) => r.id === role.id)));
}

export const rosterMoreAtom = atom<'idle' | 'busy' | 'failed'>('idle');

export const MEMBER_ROW_PX = 30;
const LINE_PX = 22;
const MIN_PAGE = 20;
const MAX_PAGE = 100;

export function pageFor(rowPx: number, height: number = window.innerHeight): number {
  return Math.min(MAX_PAGE, Math.max(MIN_PAGE, Math.ceil((2 * height) / rowPx)));
}

let open = '';
let attempt = 0;
let lastRename = '';
let chatHold: (() => void) | null = null;
const early: EarlyChannel[] = [];

export function enterRoom(server: string): void {
  if (open === server) return;
  if (open) {
    unwatchPresence(groupTopic(open));
    oweNothing();
  }
  open = server;
  attempt++;
  unheard = null;
  store.set(roomInDoubtAtom, false);
  dropTold();
  roomAgain.stop();
  linesAgain.stop();
  lastRename = '';
  early.length = 0;
  chatHold?.();
  const chat = serverChat(server);
  chat.mayRead(true);
  chat.askAccess();
  chatHold = chat.join();
  chat.awaitPutAway();
  store.set(roomAtom, null);
  store.set(roomErrorAtom, '');
  store.set(roomGoneAtom, false);
  store.set(channelRenamesAtom, null);
  store.set(memberNewsAtom, new Map());
  store.set(modNewsAtom, new Map());
  missedFrom = Infinity;
  watchPresence(groupTopic(server));
  void loadRoom();
  void loadLines();
}

const roomKey = (server: string, roster: number) => `group:${server}?roster=${roster}`;
const linesKey = (server: string, limit: number) => `group-lines:${server}?limit=${limit}`;

interface RoomAnswer {
  got: GroupRoom;
  askedAt: number;
  shutAt: number | null;
}

let linkOpens = 0;

async function askRoom(server: string, roster: number, again = false, seen?: string): Promise<RoomAnswer> {
  const askedAt = marksNow();
  const shutAt = store.get(eventsPhaseAtom) === 'open' ? null : linkOpens;
  return { got: await api.group(server, roster, again, seen), askedAt, shutAt };
}

const TOLD_MS = 2_000;
let unheard: { told: Told; shutAt: number } | null = null;
let stopAsking: (() => void) | null = null;

function dropTold(): void {
  stopAsking?.();
  stopAsking = null;
}

let owedFrom = 0;
const later = whileHidden(() => void catchUp());

function inCallHere(): boolean {
  const { phase, server } = store.get(voiceCallAtom);
  return (phase === 'joining' || phase === 'connected') && server === open;
}

function putOff(): boolean {
  if (inCallHere() || !later.putOff()) return false;
  owedFrom = roomAsk;
  findServerChat(open)?.owe('room');
  return true;
}

function oweNothing(): void {
  later.drop();
  findServerChat(open)?.settle('room');
}

async function catchUp(): Promise<void> {
  const mine = attempt;
  const account = store.get(accountAtom);
  await untilViewerSure();
  if (mine === attempt && account === store.get(accountAtom) && store.get(meAtom) !== undefined) void loadRoom();
}

export function hearOwedRoom(servers: Server[]): void {
  const room = store.get(roomAtom);
  if (!room || !store.get(roomOwedAtom)) return;
  const now = servers.find((server) => server.name === room.name);
  if (now || (room.mine && room.public === false)) findServerChat(room.name)?.onlyOpen((now?.channels ?? []).map((c) => c.name));
  if (!room.muted || !now?.muted) return;
  const { muted, title = room.title } = now;
  if (title === room.title && muted.length === room.muted.length && muted.every((channel) => room.muted?.includes(channel))) return;
  store.set(roomAtom, { ...room, muted, title });
}

function askMissed(): void {
  dropTold();
  if (!unheard || linkOpens !== unheard.shutAt + 1) return void (putOff() || loadRoom());
  const { told } = unheard;
  const topic = groupTopic(open);
  const end = (all: boolean) => {
    dropTold();
    if (all && told.to === (store.get(meAtom) ?? null)) {
      roomNeeded = Math.min(roomNeeded, roomLanded);
      missedFrom = Infinity;
      store.set(roomInDoubtAtom, false);
    } else void loadRoom([], false, told.id);
  };
  const unlisten = listenTopic(topic, (frame) => {
    if (frame.type === 'told' && frame.id === told.id) end(frame.all === true && frame.to === told.to);
  });
  const late = setTimeout(() => end(false), TOLD_MS);
  stopAsking = () => {
    unlisten();
    clearTimeout(late);
  };
  rtFill({ [topic]: told.id });
}

onPrefetch('group', (server) => {
  if (open === server) return;
  const topic = groupTopic(server);
  const roster = pageFor(MEMBER_ROW_PX);
  const limit = pageFor(LINE_PX);
  prefetch(roomKey(server, roster), topic, 'drop', () => askRoom(server, roster));
  prefetch(linesKey(server, limit), topic, 'hold', async (heard): Promise<ReadAhead> => {
    const asked = linesAskedNow(server);
    return { ...asked, ...(await api.groupMessages(server, limit, false, heard)) };
  });
  warmServerChat(server);
});

export function leaveRoom(): void {
  if (!open) return;
  unwatchPresence(groupTopic(open));
  oweNothing();
  open = '';
  attempt++;
  unheard = null;
  store.set(roomInDoubtAtom, false);
  dropTold();
  roomAgain.stop();
  linesAgain.stop();
  chatHold?.();
  chatHold = null;
  store.set(roomAtom, null);
  store.set(roomErrorAtom, '');
  store.set(roomGoneAtom, false);
  store.set(channelRenamesAtom, null);
  store.set(memberNewsAtom, new Map());
  store.set(revokedInvitesAtom, new Set<string>());
}

export const roomReads = (): number => roomLanded;
export const roomAsks = (): number => roomAsk;

export function reloadRoom(): Promise<void> {
  return open ? loadRoom() : Promise.resolve();
}

export async function groupNow(server: string): Promise<GroupRoom> {
  const askedAt = marksNow();
  const room = await looked(() => api.group(server, 1));
  withOwnMarks(room, askedAt);
  return room;
}

function followedChannel(room: GroupRoom, channel: string): { uid?: string; in: (now: GroupRoom) => string } {
  const uid = room.channels?.find((c) => c.name === channel)?.uid;
  return { uid, in: (now) => now.channels?.find((c) => uid && c.uid === uid)?.name ?? channel };
}

export async function setChannelMuted(server: string, channel: string, muted: boolean): Promise<void> {
  const room = store.get(roomAtom);
  if (!room || room.name !== server) return;
  const place = followedChannel(room, channel);
  const settle = pressMark(server, channel, muted, !!room.muted?.includes(channel));
  const show = (name: string, on: boolean) => {
    const current = store.get(roomAtom);
    if (current?.name !== server) return;
    const next = withMute(current, name, on);
    if (next !== current) store.set(roomAtom, next);
  };
  const end = (kept: boolean) => {
    const now = settle(kept);
    if (now?.channel) show(now.channel, now.on);
  };
  show(channel, muted);
  try {
    await press<object | null>({
      at: [server, 'mute', place.uid ?? channel],
      wants: muted,
      doing: muted ? 'muted' : 'unmuted',
      tries: `${muted ? 'mute' : 'unmute'} #${channel}`,
      send: () => (muted ? api.muteChannel(server, channel) : api.unmuteChannel(server, channel)),
      look: () => groupNow(server).then((now) => kept(!!now.muted?.includes(place.in(now)) === muted))
    });
    end(true);
  } catch (err) {
    end(false);
    throw err;
  }
}

export const pinsTickAtom = atom(0);

function samePins(a: GroupRoom['pins'] = {}, b: GroupRoom['pins'] = {}): boolean {
  return Object.keys({ ...a, ...b }).every((channel) => a[channel]?.length === b[channel]?.length && a[channel]?.every((id) => b[channel]?.includes(id)));
}

export const timeoutsTickAtom = atom(0);

type ModListChange = ModFact | { what: 'late'; at: number };
export type ModListEvent = ModListChange & { seq: number };

export const modListEventAtom = atom<ModListEvent | null>(null);

function keepModFact(fact: ModFact, seq?: number): void {
  store.set(modNewsAtom, withModNews(store.get(modNewsAtom), { ...fact, seq }));
}

function tellModLists(change: ModListChange): void {
  store.set(modListEventAtom, { ...change, seq: (store.get(modListEventAtom)?.seq ?? 0) + 1 });
}

export async function setPinned(server: string, channel: string, id: string, on: boolean): Promise<void> {
  const room = store.get(roomAtom);
  if (!room || room.name !== server) return;
  const same = sameAccount();
  const place = followedChannel(room, channel);
  const pinnedIn = (now: GroupRoom) => !!now.pins?.[place.in(now)]?.includes(id);
  const show = (pinned: boolean) => {
    const now = store.get(roomAtom);
    if (same() && now?.name === server && pinnedIn(now) !== pinned) store.set(roomAtom, { ...now, pins: withPin(now.pins, place.in(now), id, pinned) });
  };
  const settle = pressPin(server, pinPlace(room, channel, id), on, pinnedIn(room));
  show(on);
  try {
    await press<object | null>({
      at: [server, 'pin', place.uid ?? channel, id],
      wants: on,
      doing: on ? 'pinned' : 'unpinned',
      tries: `${on ? 'pin' : 'unpin'} message`,
      send: () => (on ? api.pinLine(server, channel, id) : api.unpinLine(server, channel, id)),
      look: () => groupNow(server).then((now) => kept(pinnedIn(now) === on))
    });
    settle(true);
    store.set(pinsTickAtom, store.get(pinsTickAtom) + 1);
  } catch (err) {
    const now = settle(false);
    if (now !== null) show(now);
    throw err;
  }
}

export async function setChannelOrder(server: string, order: string[], sent: (send: () => Promise<object>) => Promise<unknown> = (send) => send()): Promise<void> {
  const room = store.get(roomAtom);
  if (!room || room.name !== server) return;
  const mine = attempt;
  const was = room.channels ?? [];
  store.set(roomAtom, { ...room, channels: sortChannels(was, order) });
  try {
    await sent(() => api.setChannelOrder(server, order));
  } catch (err) {
    const current = store.get(roomAtom);
    if (mine === attempt && current && !(err instanceof Overtaken)) {
      store.set(roomAtom, {
        ...current,
        channels: sortChannels(
          current.channels ?? [],
          was.map((c) => c.name)
        )
      });
      void loadRoom();
    }
    throw err;
  }
}

const edits = new Set<GroupChange[]>();

store.sub(roomAtom, shownAsStored);

export async function savedInRoom<T>(
  server: string,
  saving: Promise<T>,
  isOwn: (change: GroupChange, done: T) => boolean,
  tells: (done: T, room: GroupRoom) => GroupChange
): Promise<T> {
  const heard: GroupChange[] = [];
  const landed = roomLanded;
  const same = sameAccount();
  edits.add(heard);
  const done = await saving.finally(() => edits.delete(heard));
  const room = store.get(roomAtom);
  if (!same() || room?.name !== server) return done;
  const change = tells(done, room);
  if (change.what === 'role' && !room.roles.some(({ id }) => id === change.role.id)) return done;
  if (change.seq === undefined && heard.some((one) => isOwn(one, done))) return done;
  if (change.seq !== undefined) for (const load of loads) load.heard.push(change);
  store.set(roomAtom, withGroupChange(room, change, store.get(meAtom) ?? null));
  if (landed !== roomLanded) void loadRoom();
  return done;
}

export async function editChannel(server: string, from: string, edit: ChannelEdit, givesUp = false, turn?: SaveTurn, sent: (send: () => Promise<SavedChannel>) => Promise<SavedChannel> = (send) => send()): Promise<SavedChannel> {
  const { uid, ...fields } = edit;
  const heard: GroupChange[] = [];
  edits.add(heard);
  const sending = sent(() => api.editChannel(server, from, edit, givesUp, turn));
  const isShown = (field: string) => {
    const words = fields[field as keyof typeof fields];
    const here = store.get(roomAtom);
    return here?.name === server && !!here.channels?.some((one) => (uid ? one.uid === uid : one.name === (fields.name ?? from)) && one[field as keyof typeof fields] === words);
  };
  if (turn) ownSave([server, uid ?? from], fields, turn, sending.then(({ left = [] }) => left), isShown);
  const done = await sending.finally(() => edits.delete(heard));
  const room = store.get(roomAtom);
  if (!room || room.name !== server) {
    hearChannelName(server, uid ?? from, done.name, done.save_seq);
    return done;
  }
  const change: GroupChange = { what: 'channel_renamed', channel: from, name: done.name, uid: done.uid, seq: done.save_seq };
  if (!isOlder(room, change) && !heard.some((one) => one.what === 'channel_renamed' && one.channel === from && one.name === done.name)) {
    hearChannelName(server, uid ?? from, done.name, done.save_seq);
    hearRename(room, from, done.name, done.uid);
    if (change.seq === undefined) hearRenameWithoutNumber(server, room, done.name);
  }
  const now = withSeq(store.get(roomAtom) ?? room, change);
  store.set(roomAtom, now);
  shownAsStored();
  const reworded = { what: 'channel_about' as const, channel: done.name, about: done.about, uid: done.uid, seq: done.save_seq };
  if (edit.about === undefined || isOlder(now, reworded) || heard.some((change) => change.what === 'channel_about' && change.channel === done.name && change.about === done.about)) return done;
  if (done.save_seq !== undefined) for (const load of loads) load.heard.push(reworded);
  if (!takenByAnother(now.channels, done.name, done.uid)) store.set(roomAtom, withSeq(withAbout(now, reworded), reworded));
  return done;
}

export function channelUid(server: string, channel: string): string | undefined {
  const room = store.get(roomAtom);
  return room?.name === server ? room.channels?.find((c) => c.name === channel)?.uid : undefined;
}

export function channelNameHere(server: string, uid?: string): string | undefined {
  const room = store.get(roomAtom);
  return uid && room?.name === server ? room.channels?.find((c) => c.uid === uid)?.name : undefined;
}

interface NameHeard {
  name: string;
  seq?: number;
  times: number;
  isCounted: boolean;
  olderAt: number;
  isDeleted?: boolean;
  followers: number;
  stop: () => void;
}

const namesHeard = new Map<string, NameHeard>();
let isLanding = false;
let namesCounted = 0;
const nextCount = (): number => (namesCounted += 1);
const channelKey = (server: string, channel: string): string => `${server}/${channel}`;

function whileLanding<T>(work: () => T): T {
  isLanding = true;
  try {
    return work();
  } finally {
    isLanding = false;
  }
}

export const timesNameHeard = (server: string, channel: string): number => {
  const heard = namesHeard.get(channelKey(server, channel));
  return heard ? Math.max(heard.times, heard.olderAt) : 0;
};

const isOlderName = (heard: NameHeard, seq?: number): boolean => seq !== undefined && seq < (heard.seq ?? 0);

function noteName(heard: NameHeard, name: string, seq?: number): void {
  const isHigher = seq !== undefined && seq > (heard.seq ?? -1);
  Object.assign(heard, { name, seq: isHigher ? seq : heard.seq, isCounted: seq !== undefined, times: name === heard.name && !isHigher ? heard.times : nextCount() });
}

function nameHeard(server: string, channel: string, seq?: number): void {
  const heard = namesHeard.get(channelKey(server, channel));
  if (!heard) return;
  if (isOlderName(heard, seq)) heard.olderAt = nextCount();
  else heard.times = nextCount();
}

function hearDeleted(server: string, uid?: string): void {
  const heard = uid && namesHeard.get(channelKey(server, uid));
  if (heard) heard.isDeleted = true;
}

const mayStillLoad = (server: string, channel: string): boolean => !namesHeard.get(channelKey(server, channel))?.isDeleted && [...loads].some((load) => !load.stale());

function hearRenameWithoutNumber(server: string, was: GroupRoom, name: string): void {
  const now = store.get(roomAtom);
  const one = now?.name === server ? now.channels?.find((c) => c.name === name) : undefined;
  const before = one && was.channels?.find((c) => c.uid === one.uid);
  if (!one?.uid || !before || before.name === name) return;
  const heard = namesHeard.get(channelKey(server, one.uid));
  if (!heard) return;
  noteName(heard, name, seenOf(one, 'name'));
  nameHeard(server, one.uid);
}

export function hearChannelName(server: string, channel: string, name: string, seq?: number, timesBeforeRead?: number): void {
  const heard = namesHeard.get(channelKey(server, channel));
  if (!heard || isOlderName(heard, seq)) return;
  const isNumbered = seq !== undefined;
  const isNewest = timesBeforeRead === undefined ? isNumbered || !heard.seq : timesBeforeRead >= (isNumbered ? heard.times : timesNameHeard(server, channel)) || (isNumbered && heard.isCounted);
  if (!isNewest) return;
  noteName(heard, name, seq);
  nameHeard(server, channel);
}

export function followChannelName(server: string, from: string, uid?: string): { here: () => string | undefined; last: () => string; stop: () => void } {
  const key = channelKey(server, uid ?? from);
  const here = () => channelNameHere(server, uid);
  const heard = namesHeard.get(key) ?? { name: from, times: nextCount(), isCounted: false, olderAt: 0, followers: 0, stop: () => undefined };
  if (heard.followers === 0) {
    namesHeard.set(key, heard);
    let shown: { seq?: number } | null = null;
    const hear = () => {
      if (isLanding) return;
      const name = here();
      const seq = seenOf(store.get(roomAtom)?.channels?.find((one) => one.uid === uid), 'name');
      const isNews = shown?.seq !== seq;
      shown = name ? { seq } : null;
      if (!name) return;
      if (!isOlderName(heard, seq)) noteName(heard, name, seq);
      else if (isNews) heard.olderAt = nextCount();
    };
    hear();
    heard.stop = store.sub(roomAtom, hear);
  }
  heard.followers += 1;
  return {
    here,
    last: () => heard.name,
    stop: () => {
      heard.followers -= 1;
      if (heard.followers > 0) return;
      heard.stop();
      namesHeard.delete(key);
    }
  };
}

async function inTheMeant<T>(server: string, ask: Promise<T>): Promise<T> {
  try {
    return await ask;
  } catch (err) {
    if (err instanceof ApiError && channelChanged(err.data) && open === server) void loadRoom();
    throw err;
  }
}

export async function deleteChannel(server: string, channel: string, uid?: string): Promise<void> {
  await inTheMeant(server, api.deleteChannel(server, channel, uid));
}

export function setChannelRoles(server: string, channel: string, roles: string[], uid?: string, change?: SeersChange, turn?: SaveTurn): Promise<Counted<ChannelSeers>> {
  return inTheMeant(server, api.setChannelRoles(server, channel, roles, uid, change, turn));
}

async function channelsAgain(server: string): Promise<Channel[]> {
  if (open === server) await loadRoom();
  const room = store.get(roomAtom);
  return (room?.name === server ? room : await api.group(server, 1)).channels ?? [];
}

let readingAgain: { server: string; channels: Promise<Channel[]> } | null = null;

async function channelNow(server: string, uid: string): Promise<string | undefined> {
  if (readingAgain?.server !== server) {
    const reading = { server, channels: channelsAgain(server) };
    readingAgain = reading;
    const done = () => {
      if (readingAgain === reading) readingAgain = null;
    };
    reading.channels.then(done, done);
  }
  const channels = await readingAgain!.channels.catch((): Channel[] => []);
  return channels.find((c) => c.uid === uid)?.name;
}

keepChannelBook({ uidOf: channelUid, nameNow: channelNow });

function withKeptRenamed(roles: GroupRole[], from: string, to: string): GroupRole[] {
  return withoutKept(roles, to).map((role) => (role.channels?.includes(from) ? { ...role, channels: role.channels.map((c) => (c === from ? to : c)).sort() } : role));
}

function tellRenamed(server: string, from: string, to: string): void {
  const told = store.get(channelRenamesAtom);
  store.set(channelRenamesAtom, { server, renames: [...(told?.server === server ? told.renames : []), { from, to }] });
}

function applyRename(room: GroupRoom, from: string, to: string): void {
  const channels = room.channels ?? [];
  if (from === to || !channels.some((c) => c.name === from)) return;
  store.set(roomAtom, {
    ...room,
    channels: channels.filter((c) => c.name !== to).map((c) => (c.name === from ? { ...c, name: to } : c)),
    roles: withKeptRenamed(room.roles, from, to),
    muted: room.muted?.map((c) => (c === from ? to : c)) ?? room.muted,
    pins: room.pins && from in room.pins ? Object.fromEntries(Object.entries(room.pins).map(([c, ids]) => [c === from ? to : c, ids])) : room.pins,
    voice: room.voice && from in room.voice ? Object.fromEntries(Object.entries(room.voice).map(([c, people]) => [c === from ? to : c, people])) : room.voice
  });
  const chat = findServerChat(room.name);
  chat?.moveChannelLines(from, to);
  if (!channels.some((c) => c.name === from && isVoice(c))) chat?.followChannel();
  renameCallChannel(room.name, from, to);
  tellRenamed(room.name, from, to);
}

function crossLoads(server: string): void {
  for (const load of loads) load.crossed = true;
  findServerChat(server)?.late.cross();
}

function hearRenameEarly(from: string, to: string): void {
  crossLoads(open);
  renameMark(open, from, to);
  tellRenamed(open, from, to);
  findServerChat(open)?.followChannel();
  void loadLines();
}

function hearRename(room: GroupRoom, from: string, to: string, uid?: string): void {
  const rename = `${room.name}/${from}/${to}`;
  const has = (name: string) => (room.channels ?? []).some((c) => c.name === name) && !takenByAnother(room.channels, name, uid);
  if (from === to || (rename === lastRename && !has(from))) return;
  lastRename = rename;
  crossLoads(room.name);
  const behind = takenByAnother(room.channels, to, uid);
  if (!behind && !takenByAnother(room.channels, from, uid)) renameMark(room.name, from, to);
  if (has(from) && !behind) applyRename(room, from, to);
  else if (has(to) || uid) {
    if (has(to)) findServerChat(room.name)?.followChannel();
    if ([...loads].every((load) => load.slow || load.stale())) void loadRoom();
  }
}

type MissedRename = (server: string, from: string, to: string) => void;
const missedRename = new Set<MissedRename>();

export function onMissedRename(run: MissedRename): void {
  missedRename.add(run);
}

function followMissed(was: GroupRoom, now: Channel[]): string[] | null {
  const chat = findServerChat(was.name);
  const steps = missedRenames(was.channels ?? [], now, chat ? store.get(chat.channelAtom) : '');
  if (steps.length === 0) return null;
  const moving = new Set(steps.map(({ from }) => from));
  const gone = (was.channels ?? []).filter((c) => !moving.has(c.name) && steps.some(({ to }) => to === c.name));
  for (const { name } of gone) {
    dropMark(was.name, name);
    chat?.emptyChannel(name);
  }
  chat?.late.cross();
  for (const { from, to } of steps) {
    renameMark(was.name, from, to);
    for (const run of missedRename) run(was.name, from, to);
    applyRename(store.get(roomAtom) ?? was, from, to);
  }
  return gone.map((c) => c.name);
}

const reads = (room: GroupRoom): boolean => room.public !== false || room.mine || !!room.admin;

function awaitLines(room: GroupRoom): void {
  findServerChat(room.name)?.awaitChannels((room.channels ?? []).filter((c) => !isVoice(c)).map((c) => c.name));
}

function pickUpLines(server: string): void {
  findServerChat(server)?.pickUp();
  void loadLines();
}

function startClean(room: GroupRoom): void {
  findServerChat(room.name)?.putKept(room.channels ?? [], reads(room) && room.mine);
  findServerChat(room.name)?.keepOnly(reads(room) ? (room.channels ?? []).map((c) => c.name) : []);
}

function putLinesAway(room: GroupRoom): void {
  const chat = findServerChat(room.name);
  for (const c of room.channels ?? []) if (!isVoice(c)) chat?.emptyChannel(c.name, c.uid);
  store.set(pinsTickAtom, store.get(pinsTickAtom) + 1);
}

const loads = new Set<{ heard: GroupChange[]; crossed: boolean; slow: boolean; stale: () => boolean }>();
let roomAsk = 0;
let roomNeeded = 0;
let roomLanded = 0;
let roomReadAt = 0;
const ROOM_KEEPS_MS = 30 * 60_000;
let refreshMissed: { ask: number; err: unknown } = { ask: 0, err: null };
let linkReturned = false;
const roomAgain = askAgain(() => void loadRoom([], true), viewerSure);
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) roomAgain.returned();
});

const saysGone = (err: unknown): boolean => statusOf(err) === 404 && messageOf(err) === 'no such group';

function nameReused(was: GroupRoom, now: GroupRoom): boolean {
  const [before, after] = [was, now].map((room) => room.channels?.find((c) => c.home)?.uid);
  return !!before && !!after && before !== after;
}

function memberWaits(room: GroupRoom): Pick<ServerWaits, 'timeout' | 'role'> {
  const me = store.get(meAtom);
  const row = me ? room.roster?.find((m) => m.name === me) : undefined;
  return {
    timeout: row && (row.timeout ?? null),
    role: me && (row || room.holders) ? Math.max(0, ...rolesOf(room, me).map((role) => role.cooldown ?? 0)) : undefined
  };
}

const joinsMe = (change: GroupChange): boolean => change.what === 'joined' && change.who === store.get(meAtom);

function catchUpLines(room: GroupRoom, heard: GroupChange[]): void {
  const opened = room.public === false ? room.mine && heard.some(joinsMe) : isOutside(room) && heard.some((change) => change.what === 'access');
  if (opened && !room.shield) {
    awaitLines(room);
    pickUpLines(room.name);
    return;
  }
  const text = new Set((room.channels ?? []).filter((c) => !isVoice(c)).map((c) => c.name));
  const made = heard.flatMap((change) => (change.what === 'channel' && text.has(change.channel.name) ? [change.channel.name] : []));
  if (made.length === 0) return;
  const chat = findServerChat(room.name);
  chat?.followChannel();
  chat?.awaitChannels(made);
  void loadLines();
}

function linesAfterMiss(room: GroupRoom): void {
  if (linesRefused && reads(room) && !room.shield) {
    awaitLines(room);
    pickUpLines(room.name);
  } else linesAgain.returned();
}

async function loadRoom(carried: GroupChange[] = [], retry = false, seen?: string): Promise<void> {
  const server = open;
  const mine = attempt;
  const account = store.get(accountAtom);
  const ask = ++roomAsk;
  const readFrom = Date.now();
  if (!retry) roomNeeded = ask;
  linkReturned = false;
  const had = store.get(roomAtom);
  const shown = had?.name === server ? (had.roster?.length ?? 0) : 0;
  const missed = roomAgain.missing();
  const login = lastLogin();
  const waits = findServerChat(server)?.waitsSeen();
  const stale = () => mine !== attempt || account !== store.get(accountAtom) || ask < roomLanded;
  const load = { heard: [...carried], crossed: false, slow: false, stale };
  loads.add(load);
  const othersRun = () => [...loads].some((other) => other !== load && !other.slow && !other.stale());
  const newerMissed = () => ask < Math.min(roomNeeded, refreshMissed.ask) && !othersRun() && roomAgain.missed(refreshMissed.err);
  roomAgain.asking();
  const limit = setTimeout(() => {
    load.slow = true;
    if (!stale()) store.set(roomInDoubtAtom, false);
    if (!stale() && ask > refreshMissed.ask) refreshMissed = { ask, err: null };
    if (!stale() && !othersRun() && roomLanded < roomNeeded) roomAgain.missed(null);
  }, SLOW_MS);
  try {
    const roster = Math.min(MAX_PAGE, Math.max(pageFor(MEMBER_ROW_PX), shown));
    const { got, askedAt, shutAt } = await (takePrefetched<RoomAnswer>(roomKey(server, roster))?.answer ?? askRoom(server, roster, missed, seen));
    if (stale()) return;
    const owed = !!findServerChat(server) && store.get(serverChat(server).owedAtom).has('room');
    if ((missed || load.slow || owed) && (login !== lastLogin() || !viewerSure())) return void (load.slow || roomAgain.missed(null));
    let before = store.get(roomAtom);
    if (load.crossed) return load.slow ? undefined : loadRoom(before ? [] : load.heard.filter((change) => change.what === 'access' || joinsMe(change)));
    roomLanded = ask;
    roomReadAt = readFrom;
    unheard = got.told && shutAt !== null ? { told: got.told, shutAt } : null;
    if (!newerMissed()) roomAgain.stop();
    const { room: replayed, asks } = replayChanges(got, load.heard, store.get(meAtom) ?? null, early);
    const taken = before?.name === server ? whileLanding(() => followMissed(before!, replayed.channels ?? [])) : null;
    if (taken) before = store.get(roomAtom);
    if (before?.name === server) for (const c of before.channels ?? []) if (takenByAnother(replayed.channels, c.name, c.uid)) dropMark(server, c.name);
    const room = withOwnMarks(replayed, askedAt);
    rosterAsk++;
    store.set(rosterMoreAtom, 'idle');
    const joined = before?.name === server && room.public === false && room.mine && !before.mine;
    const opened = before?.name === server && !reads(before) && reads(room);
    const again = (joined || opened) && !room.shield;
    const closed = before?.name === server && reads(before) && !reads(room) && !room.shield;
    if (again) awaitLines(room);
    if (before?.name !== server) startClean(room);
    findServerChat(server)?.mayRead(reads(room));
    findServerChat(server)?.maySay(room.mine);
    store.set(roomAtom, room);
    if (ask > missedFrom) {
      missedFrom = Infinity;
      store.set(missedReadsAtom, store.get(missedReadsAtom) + 1);
      store.set(timeoutsTickAtom, store.get(timeoutsTickAtom) + 1);
    }
    for (const one of room.channels ?? []) nameHeard(server, one.uid ?? one.name, seenOf(one, 'name'));
    store.set(roomErrorAtom, '');
    if (before?.name === server && nameReused(before, room)) store.set(roomGoneAtom, false);
    if (before?.name === server && !samePins(before.pins, room.pins)) store.set(pinsTickAtom, store.get(pinsTickAtom) + 1);
    if (waits) findServerChat(server)?.settleWaits(memberWaits(room), room.channels ?? [], waits);
    const remade = findServerChat(server)?.emptyRemade(room.channels ?? []) ?? [];
    if (before && before.name === server) {
      reconcileChannels(server, before.channels ?? [], room.channels ?? [], [...remade, ...(taken ?? [])], taken !== null);
      if (again) pickUpLines(server);
      else if (joined) void loadLines();
      else if (closed) putLinesAway(room);
    } else {
      catchUpLines(room, load.heard);
      if (missed) linesAfterMiss(room);
    }
    if (ask > owedFrom) oweNothing();
    store.set(roomInDoubtAtom, false);
    if (before ? asks.has('roster') : asks.size > 0) void loadRoom();
    else if (linkReturned) askMissed();
  } catch (err) {
    if (stale() || (load.slow && mayRecover(err))) return;
    store.set(roomInDoubtAtom, false);
    if (statusOf(err) === 404) roomLanded = ask;
    store.set(roomErrorAtom, statusOf(err) === 404 ? 'no such group' : messageOf(err));
    if (store.get(roomAtom) && saysGone(err)) store.set(roomGoneAtom, true);
    if (!mayRecover(err) && ask > owedFrom) oweNothing();
    if (store.get(roomAtom) && mayRecover(err) && ask > refreshMissed.ask) refreshMissed = { ask, err };
    if (othersRun()) return;
    if (!roomAgain.missed(err) && !newerMissed()) roomAgain.stop();
    if (linkReturned) void loadRoom();
  } finally {
    clearTimeout(limit);
    loads.delete(load);
  }
}

export function reloadLines(): void {
  if (open) void loadLines();
}

onOwnRename(() => {
  if (!open) return;
  for (const load of loads) load.crossed = true;
  void loadRoom();
  void loadLines();
});

function reconcileChannels(server: string, was: Channel[], now: Channel[], remade: string[], moved: boolean): void {
  const had = new Set(was.map((c) => c.name));
  const has = new Set(now.map((c) => c.name));
  const came = now.filter((c) => !had.has(c.name));
  const went = was.filter((c) => !has.has(c.name));
  const chat = findServerChat(server);
  for (const c of went) chat?.dropChannel(c.name);
  if (went.length > 0) chat?.reconnect();
  else if (came.some((c) => !isVoice(c))) chat?.followChannel();
  chat?.awaitChannels([...came.filter((c) => !isVoice(c)).map((c) => c.name), ...remade]);
  if (came.length > 0 || remade.length > 0 || moved) void loadLines();
}

let lineAsk = 0;
let newestLines: Late<ChatLine> | null = null;
let linesRefused = false;
const linesAgain = askAgain(
  () => void loadLines(),
  () => store.get(roomAtom) !== null || !store.get(roomErrorAtom)
);

type ReadAhead = AskedAt & GroupLines;

function linesReadAhead(server: string, limit: number, heard: () => boolean): Promise<ReadAhead> | null {
  let renamed = false;
  const early = takePrefetched<ReadAhead>(linesKey(server, limit), () => !renamed && heard());
  if (!early) return null;
  renamed = early.frames.some((frame) => frame.type === 'group' && frame.what === 'channel_renamed');
  if (!renamed) return early.answer;
  early.answer.catch(() => undefined);
  return null;
}

async function loadLines(): Promise<void> {
  const server = open;
  const mine = attempt;
  const me = store.get(meAtom);
  const ask = ++lineAsk;
  const chat = serverChat(server);
  const again = linesAgain.missing();
  const limit = pageFor(LINE_PX);
  const stale = () => mine !== attempt || me !== store.get(meAtom);
  linesAgain.asking();
  linesRefused = false;
  const asked = chat.ask();
  newestLines = asked.late;
  let slow: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(slow);
    if (stale()) return false;
    slow = setTimeout(() => {
      if (!again && !stale() && ask === lineAsk) linesAgain.missed(null);
    }, SLOW_MS);
    return true;
  };
  heard();
  try {
    const early = again ? null : linesReadAhead(server, limit, heard);
    const answer = early ? await early : { ...asked, ...(await api.groupMessages(server, limit, again, heard)) };
    if (stale()) return;
    if (asked.late.crossed()) return newestLines?.crossed() ? loadLines() : undefined;
    chat.seedChannels(answer.pages, { ...answer, late: asked.late });
    if (ask === lineAsk) linesAgain.stop();
  } catch (err) {
    if (stale() || ask !== lineAsk || linesAgain.missed(err)) return;
    linesAgain.stop();
    linesRefused = true;
    chat.seedChannels({});
  } finally {
    clearTimeout(slow);
    asked.late.close();
  }
}

let rosterAsk = 0;
const memberAsks = new Set<GroupChange[]>();

export async function loadMoreMembers(height?: number): Promise<void> {
  const room = store.get(roomAtom);
  if (!room?.roster || !room.roster_next || store.get(rosterMoreAtom) === 'busy') return;
  const server = room.name;
  const shown = room.roster;
  const mine = attempt;
  const account = store.get(accountAtom);
  const ask = rosterAsk;
  const stale = () => mine !== attempt || account !== store.get(accountAtom) || ask !== rosterAsk;
  const heard: GroupChange[] = [];
  memberAsks.add(heard);
  store.set(rosterMoreAtom, 'busy');
  try {
    const page = await api.groupMembersPage(server, { limit: pageFor(MEMBER_ROW_PX, height), after: room.roster_next });
    const now = store.get(roomAtom);
    if (stale() || !now?.roster || now.name !== server) return;
    const have = new Set(shown.map((m) => m.name));
    const roster = sortMembers([...shown, ...page.members.filter((m) => !have.has(m.name))], now.member_order);
    store.set(roomAtom, replayMembers({ ...now, roster, roster_next: page.next }, heard, store.get(meAtom) ?? null).room);
    store.set(rosterMoreAtom, 'idle');
  } catch {
    if (!stale()) store.set(rosterMoreAtom, 'failed');
  } finally {
    memberAsks.delete(heard);
  }
}

async function reloadRoster(): Promise<void> {
  const room = store.get(roomAtom);
  if (!room?.roster) return;
  const server = room.name;
  const mine = attempt;
  const account = store.get(accountAtom);
  const ask = ++rosterAsk;
  const heard: GroupChange[] = [];
  memberAsks.add(heard);
  store.set(rosterMoreAtom, 'idle');
  try {
    const page = await api.groupMembersPage(server, { limit: pageFor(MEMBER_ROW_PX) });
    const now = store.get(roomAtom);
    if (mine !== attempt || account !== store.get(accountAtom) || ask !== rosterAsk || !now || now.name !== server) return;
    const { room: next, again } = replayMembers({ ...now, roster: page.members, roster_next: page.next }, heard, store.get(meAtom) ?? null);
    rosterAsk++;
    store.set(rosterMoreAtom, 'idle');
    store.set(roomAtom, next);
    if (again) void reloadRoster();
  } catch {
  } finally {
    memberAsks.delete(heard);
  }
}

function hearEarly(change: GroupChange): void {
  switch (change.what) {
    case 'channel_renamed':
      if (change.seq !== undefined) hearChannelName(open, change.uid ?? change.channel, change.name, change.seq);
      hearRenameEarly(change.channel, change.name);
      return;
    case 'unchannel':
      findServerChat(open)?.emptyChannel(change.channel);
      return;
    case 'title':
      if (change.slug) learnSlugs([{ name: open, slug: change.slug }]);
      return;
    case 'timeout':
      if (change.who === store.get(meAtom)) findServerChat(open)?.settleWaits({ timeout: change.until }, []);
      return;
    case 'deleted':
      store.set(roomGoneAtom, true);
      return;
    default:
      return;
  }
}

function apply(change: GroupChange): void {
  if (waitsForName(store.get(roomAtom)?.channels, change, early)) return;
  const freed = takeFreed(change, early);
  applyNow(change);
  for (const made of freed) apply(made);
}

function applyNow(change: GroupChange): void {
  for (const load of loads) load.heard.push(change);
  for (const heard of [...memberAsks, ...edits]) heard.push(change);
  const room = store.get(roomAtom);
  if (change.what === 'unchannel') hearDeleted(open, change.uid);
  if (change.what === 'unchannel' && !takenByAnother(room?.channels, change.channel, change.uid)) dropMark(open, change.channel);
  if (!room) return hearEarly(change);
  const older = isOlder(room, change);
  const late = change.seq !== undefined && isBeforeRead(room, change) ? change.seq : null;
  if (change.seq !== undefined && room.save_seq !== undefined && Date.now() - roomReadAt > ROOM_KEEPS_MS && [...loads].every((load) => load.slow || load.stale())) void loadRoom();
  if (change.what === 'channel_renamed') {
    if (older) return;
    const channel = change.uid ?? change.channel;
    const isListed = room.channels?.some((one) => isIts(one, change) || isIts(one, { ...change, channel: change.name }));
    if (isListed || (change.seq !== undefined && mayStillLoad(room.name, channel))) hearChannelName(room.name, channel, change.name, change.seq);
    hearRename(room, change.channel, change.name, change.uid);
    if (change.seq === undefined) hearRenameWithoutNumber(room.name, room, change.name);
    return store.set(roomAtom, withSeq(store.get(roomAtom) ?? room, change));
  }
  const me = store.get(meAtom) ?? null;
  const ask = mustAsk(room, change, me);
  const next = withGroupChange(room, change, me);
  const opens = change.what === 'access' && change.public && isOutside(room);
  if (opens) awaitLines(room);
  if (!older) store.set(memberNewsAtom, withMemberNews(store.get(memberNewsAtom), change));
  if (next !== room) store.set(roomAtom, next);
  const chat = findServerChat(room.name);
  chat?.mayRead(reads(next));
  if ((change.what === 'joined' || change.what === 'left' || change.what === 'banned') && change.who === me) chat?.maySay(change.what === 'joined');
  switch (change.what) {
    case 'banned':
      if (change.who !== me && (!older || late !== null)) keepModFact({ what: 'banned', who: change.who, reason: change.reason }, change.seq);
      if (change.who !== me && !older) tellModLists({ what: 'banned', who: change.who, reason: change.reason });
      else if (change.who !== me && late !== null) tellModLists({ what: 'late', at: late });
      break;
    case 'unbanned':
      if (!older || late !== null) keepModFact({ what: 'unbanned', who: change.who }, change.seq);
      if (!older) tellModLists({ what: 'unbanned', who: change.who });
      else if (late !== null) tellModLists({ what: 'late', at: late });
      break;
    case 'channel':
      if (next === room) break;
      chat?.emptyChannel(change.channel.name, change.channel.uid);
      if (!isVoice(change.channel)) chat?.followChannel();
      break;
    case 'unchannel':
      if (next !== room) chat?.emptyChannel(change.channel);
      break;
    case 'pin':
    case 'unpin':
      hearPin(open, pinPlace(room, change.channel, change.id), change.what === 'pin');
      if (next !== room) store.set(pinsTickAtom, store.get(pinsTickAtom) + 1);
      break;
    case 'channel_cooldown':
      if (!older) chat?.settleWaits({}, [{ name: next.channels?.find((c) => change.uid && c.uid === change.uid)?.name ?? change.channel, cooldown: change.cooldown }]);
      break;
    case 'title':
      if (change.slug && !older) learnSlugs([{ name: room.name, slug: change.slug }]);
      break;
    case 'access':
      if (opens) pickUpLines(room.name);
      else if (isOutside(room)) putLinesAway(next);
      break;
    case 'timeout':
      if (change.who === me) chat?.settleWaits({ timeout: change.until }, []);
      keepModFact({ what: 'timeout', who: change.who, until: change.until });
      tellModLists({ what: 'timeout', who: change.who, until: change.until });
      store.set(timeoutsTickAtom, store.get(timeoutsTickAtom) + 1);
      break;
    case 'deleted':
      store.set(roomGoneAtom, true);
      break;
    default:
      break;
  }
  if (ask === 'room') void loadRoom();
  if (ask === 'roster') void reloadRoster();
}

let heldMembers = new Set<string>();
store.sub(roomAtom, () => {
  const room = store.get(roomAtom);
  const chat = room && findServerChat(room.name);
  if (chat) chat.openToAll = room.public === true && !room.shield;
});

store.sub(roomAtom, () => {
  const names = new Set((store.get(roomAtom)?.roster ?? []).map((member) => member.name));
  for (const name of heldMembers) if (!names.has(name)) releasePresence(name);
  for (const name of names) if (!heldMembers.has(name)) holdPresence(name);
  heldMembers = names;
});

onEvents((event) => {
  if (event.type === 'link') {
    if (event.phase === 'open') linkOpens++;
    else dropTold();
  }
  if (!open) return;
  if (event.type === 'group') {
    if (event.group === open) apply(event);
  } else if (event.type === 'link' && event.phase === 'open') {
    if (store.get(roomAtom)) {
      store.set(roomInDoubtAtom, true);
      missedFrom = roomAsk;
      store.set(linkReturnsAtom, store.get(linkReturnsAtom) + 1);
      askMissed();
    } else {
      linkReturned = true;
      roomNeeded = roomAsk + 1;
      roomAgain.returned();
    }
    linesAgain.returned();
  }
});
