import { learnSlugs } from '@/infra/group-slugs';
import { atom } from 'jotai';
import { selectAtom } from 'jotai/utils';

import { api, type Channel, type GroupMember, type GroupRole, type GroupRoom, isVoice, messageOf, statusOf } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { meAtom, onOwnRename } from '@/infra/atoms/auth-atoms';
import { paletteAtom } from '@/infra/atoms/settings-atoms';
import { type AskedAt, type ChatLine, findServerChat, linesAskedNow, serverChat, warmServerChat } from '@/infra/atoms/chat-atoms';
import { renameCallChannel } from '@/infra/atoms/voice-pip-atoms';
import { holdPresence, onEvents, releasePresence, unwatchPresence, watchPresence } from '@/infra/events';
import { type GroupChange, groupTopic } from '@/infra/frames';
import type { Late } from '@/infra/late-changes';
import { onPrefetch, prefetch, takePrefetched } from '@/infra/prefetch';
import { memberOrder, sortMembers } from '@/infra/member-list';
import type { ServerWaits } from '@/infra/send-waits';
import { store } from '@/infra/store';
import { ensureContrast, fromHex, hex, isHex } from '@/infra/theme';
import { replaysOnLoad, replayVoice, withoutVoice, withVoiceChange } from '@/infra/voice-facts';

export const roomAtom = atom<GroupRoom | null>(null);
export const roomErrorAtom = atom('');
export const roomGoneAtom = atom(false);
export const channelRenamedAtom = atom<{ from: string; to: string } | null>(null);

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
const LINES_SLOW_MS = 10_000;
const MIN_PAGE = 20;
const MAX_PAGE = 100;

export function pageFor(rowPx: number, height: number = window.innerHeight): number {
  return Math.min(MAX_PAGE, Math.max(MIN_PAGE, Math.ceil((2 * height) / rowPx)));
}

let open = '';
let attempt = 0;
let lastRename = '';
let chatHold: (() => void) | null = null;

export function enterRoom(server: string): void {
  if (open === server) return;
  if (open) unwatchPresence(groupTopic(open));
  open = server;
  attempt++;
  linesAgain.stop();
  lastRename = '';
  chatHold?.();
  chatHold = serverChat(server).join();
  store.set(roomAtom, null);
  store.set(roomErrorAtom, '');
  store.set(roomGoneAtom, false);
  store.set(channelRenamedAtom, null);
  watchPresence(groupTopic(server));
  void loadRoom();
  void loadLines();
}

const roomKey = (server: string, roster: number) => `group:${server}?roster=${roster}`;
const linesKey = (server: string, limit: number) => `group-lines:${server}?limit=${limit}`;

onPrefetch('group', (server) => {
  if (open === server) return;
  const topic = groupTopic(server);
  const roster = pageFor(MEMBER_ROW_PX);
  const limit = pageFor(LINE_PX);
  prefetch(roomKey(server, roster), topic, 'drop', () => api.group(server, roster));
  prefetch(linesKey(server, limit), topic, 'hold', async (heard): Promise<ReadAhead> => {
    const asked = linesAskedNow(server);
    return { ...asked, lines: await api.groupMessages(server, limit, false, heard) };
  });
  warmServerChat(server);
});

export function leaveRoom(): void {
  if (!open) return;
  unwatchPresence(groupTopic(open));
  open = '';
  attempt++;
  linesAgain.stop();
  chatHold?.();
  chatHold = null;
  store.set(roomAtom, null);
  store.set(roomErrorAtom, '');
  store.set(roomGoneAtom, false);
  store.set(channelRenamedAtom, null);
}

export function reloadRoom(): Promise<void> {
  return open ? loadRoom() : Promise.resolve();
}

export async function setChannelMuted(server: string, channel: string, muted: boolean): Promise<void> {
  const room = store.get(roomAtom);
  if (!room || room.name !== server) return;
  const was = room.muted ?? [];
  const now = muted ? (was.includes(channel) ? was : [...was, channel].sort()) : was.filter((c) => c !== channel);
  store.set(roomAtom, { ...room, muted: now });
  try {
    if (muted) await api.muteChannel(server, channel);
    else await api.unmuteChannel(server, channel);
  } catch (err) {
    const current = store.get(roomAtom);
    if (current && current.name === server) store.set(roomAtom, { ...current, muted: was });
    throw err;
  }
}

function withPin(pins: Record<string, string[]> | undefined, channel: string, id: string, on: boolean): Record<string, string[]> {
  const was = pins?.[channel] ?? [];
  const now = on ? (was.includes(id) ? was : [id, ...was]) : was.filter((p) => p !== id);
  const out = { ...pins };
  if (now.length > 0) out[channel] = now;
  else delete out[channel];
  return out;
}

export const pinsTickAtom = atom(0);

export const timeoutsTickAtom = atom(0);

export type ModListEvent =
  | { seq: number; what: 'timeout'; who: string; until: number | null }
  | { seq: number; what: 'banned'; who: string; reason: string }
  | { seq: number; what: 'unbanned'; who: string };

export const modListEventAtom = atom<ModListEvent | null>(null);

type ModListChange = { what: 'timeout'; who: string; until: number | null } | { what: 'banned'; who: string; reason: string } | { what: 'unbanned'; who: string };

function tellModLists(change: ModListChange): void {
  store.set(modListEventAtom, { ...change, seq: (store.get(modListEventAtom)?.seq ?? 0) + 1 });
}

export async function setPinned(server: string, channel: string, id: string, on: boolean): Promise<void> {
  const room = store.get(roomAtom);
  if (!room || room.name !== server) return;
  const was = room.pins;
  store.set(roomAtom, { ...room, pins: withPin(was, channel, id, on) });
  try {
    if (on) await api.pinLine(server, channel, id);
    else await api.unpinLine(server, channel, id);
    store.set(pinsTickAtom, store.get(pinsTickAtom) + 1);
  } catch (err) {
    const current = store.get(roomAtom);
    if (current && current.name === server) store.set(roomAtom, { ...current, pins: was });
    throw err;
  }
}

function sortChannels(channels: Channel[], order: string[]): Channel[] {
  const at = new Map(order.map((name, i) => [name, i]));
  const named = channels.filter((c) => at.has(c.name)).sort((a, b) => (at.get(a.name) ?? 0) - (at.get(b.name) ?? 0));
  return [...named, ...channels.filter((c) => !at.has(c.name))];
}

export async function setChannelOrder(server: string, order: string[]): Promise<void> {
  const room = store.get(roomAtom);
  if (!room || room.name !== server) return;
  const was = room.channels ?? [];
  store.set(roomAtom, { ...room, channels: sortChannels(was, order) });
  try {
    await api.setChannelOrder(server, order);
  } catch (err) {
    const current = store.get(roomAtom);
    if (current && current.name === server)
      store.set(roomAtom, {
        ...current,
        channels: sortChannels(
          current.channels ?? [],
          was.map((c) => c.name)
        )
      });
    throw err;
  }
}

export async function editChannel(server: string, from: string, edit: { name?: string; about?: string }): Promise<void> {
  const done = await api.editChannel(server, from, edit);
  const room = store.get(roomAtom);
  if (!room || room.name !== server) return;
  hearRename(room, from, done.name);
  applyAbout(store.get(roomAtom) ?? room, done.name, done.about);
}

function applyAbout(room: GroupRoom, channel: string, about: string): void {
  const channels = room.channels ?? [];
  if (!channels.some((c) => c.name === channel && c.about !== about)) return;
  store.set(roomAtom, { ...room, channels: channels.map((c) => (c.name === channel ? { ...c, about } : c)) });
}

function withoutKept(roles: GroupRole[], channel: string): GroupRole[] {
  return roles.map((role) => (role.channels?.includes(channel) ? { ...role, channels: role.channels.filter((c) => c !== channel) } : role));
}

function withKeptRenamed(roles: GroupRole[], from: string, to: string): GroupRole[] {
  return withoutKept(roles, to).map((role) => (role.channels?.includes(from) ? { ...role, channels: role.channels.map((c) => (c === from ? to : c)).sort() } : role));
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
  store.set(channelRenamedAtom, { from, to });
}

function crossLoads(server: string): void {
  for (const load of loads) load.crossed = true;
  findServerChat(server)?.late.cross();
}

function hearRenameEarly(from: string, to: string): void {
  crossLoads(open);
  store.set(channelRenamedAtom, { from, to });
  void loadLines();
}

function hearRename(room: GroupRoom, from: string, to: string): void {
  const rename = `${room.name}/${from}/${to}`;
  const has = (name: string) => (room.channels ?? []).some((c) => c.name === name);
  if (from === to || (rename === lastRename && !has(from))) return;
  lastRename = rename;
  crossLoads(room.name);
  if (has(from)) applyRename(room, from, to);
  else if (has(to) && loads.size === 0) void loadRoom();
}

const reads = (room: GroupRoom): boolean => room.public !== false || room.mine || !!room.admin;

function awaitLines(room: GroupRoom): void {
  findServerChat(room.name)?.awaitChannels((room.channels ?? []).filter((c) => !isVoice(c)).map((c) => c.name));
}

function pickUpLines(server: string): void {
  findServerChat(server)?.pickUp();
  void loadLines();
}

function putLinesAway(room: GroupRoom): void {
  const chat = findServerChat(room.name);
  for (const c of room.channels ?? []) if (!isVoice(c)) chat?.emptyChannel(c.name, c.uid);
  store.set(pinsTickAtom, store.get(pinsTickAtom) + 1);
}

const loads = new Set<{ heard: GroupChange[]; crossed: boolean }>();

function memberWaits(room: GroupRoom): Pick<ServerWaits, 'timeout' | 'role'> {
  const me = store.get(meAtom);
  const row = me ? room.roster?.find((m) => m.name === me) : undefined;
  return {
    timeout: row && (row.timeout ?? null),
    role: me && (row || room.holders) ? Math.max(0, ...rolesOf(room, me).map((role) => role.cooldown ?? 0)) : undefined
  };
}

async function loadRoom(): Promise<void> {
  const server = open;
  const mine = attempt;
  const had = store.get(roomAtom);
  const shown = had?.name === server ? (had.roster?.length ?? 0) : 0;
  const load = { heard: [] as GroupChange[], crossed: false };
  const waits = findServerChat(server)?.waitsSeen();
  loads.add(load);
  try {
    const roster = Math.min(MAX_PAGE, Math.max(pageFor(MEMBER_ROW_PX), shown));
    const got = await (takePrefetched<GroupRoom>(roomKey(server, roster))?.answer ?? api.group(server, roster));
    if (mine !== attempt) return;
    if (load.crossed) return loadRoom();
    const room = replayVoice(got, load.heard);
    const before = store.get(roomAtom);
    rosterAsk++;
    store.set(rosterMoreAtom, 'idle');
    const joined = before?.name === server && room.public === false && room.mine && !before.mine;
    const opened = before?.name === server && !reads(before) && reads(room);
    const again = (joined || opened) && !room.shield;
    const closed = before?.name === server && reads(before) && !reads(room) && !room.shield;
    if (again) awaitLines(room);
    store.set(roomAtom, room);
    store.set(roomErrorAtom, '');
    if (waits) findServerChat(server)?.settleWaits(memberWaits(room), room.channels ?? [], waits);
    const remade = findServerChat(server)?.emptyRemade(room.channels ?? []) ?? [];
    if (before && before.name === server) {
      reconcileChannels(server, before.channels ?? [], room.channels ?? [], remade);
      if (again) pickUpLines(server);
      else if (joined) void loadLines();
      else if (closed) putLinesAway(room);
    }
  } catch (err) {
    if (mine !== attempt) return;
    store.set(roomErrorAtom, statusOf(err) === 404 ? 'no such group' : messageOf(err));
  } finally {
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

function reconcileChannels(server: string, was: Channel[], now: Channel[], remade: string[]): void {
  const had = new Set(was.map((c) => c.name));
  const has = new Set(now.map((c) => c.name));
  const came = now.filter((c) => !had.has(c.name));
  const went = was.filter((c) => !has.has(c.name));
  const chat = findServerChat(server);
  for (const c of went) chat?.dropChannel(c.name);
  if (went.length > 0) chat?.reconnect();
  else if (came.some((c) => !isVoice(c))) chat?.followChannel();
  chat?.awaitChannels([...came.filter((c) => !isVoice(c)).map((c) => c.name), ...remade]);
  if (came.length > 0 || remade.length > 0) void loadLines();
}

function sameNames(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((name) => b.includes(name));
}

let lineAsk = 0;
let newestLines: Late<ChatLine> | null = null;
const linesAgain = askAgain(
  () => void loadLines(),
  () => store.get(roomAtom) !== null || !store.get(roomErrorAtom)
);

interface ReadAhead extends AskedAt {
  lines: Record<string, ChatLine[]>;
}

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
  const asked = chat.ask();
  newestLines = asked.late;
  let slow: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(slow);
    if (stale()) return false;
    slow = setTimeout(() => {
      if (!again && !stale() && ask === lineAsk) linesAgain.missed(null);
    }, LINES_SLOW_MS);
    return true;
  };
  heard();
  try {
    const early = again ? null : linesReadAhead(server, limit, heard);
    const answer = early ? await early : { ...asked, lines: await api.groupMessages(server, limit, again, heard) };
    if (stale()) return;
    if (asked.late.crossed()) return newestLines?.crossed() ? loadLines() : undefined;
    chat.seedChannels(answer.lines, { ...answer, late: asked.late });
    if (ask === lineAsk) linesAgain.stop();
  } catch (err) {
    if (stale() || ask !== lineAsk || linesAgain.missed(err)) return;
    linesAgain.stop();
    chat.seedChannels({});
  } finally {
    clearTimeout(slow);
    asked.late.close();
  }
}

let rosterAsk = 0;

export async function loadMoreMembers(height?: number): Promise<void> {
  const room = store.get(roomAtom);
  if (!room?.roster || !room.roster_next || store.get(rosterMoreAtom) === 'busy') return;
  const server = room.name;
  const mine = attempt;
  const ask = rosterAsk;
  store.set(rosterMoreAtom, 'busy');
  try {
    const page = await api.groupMembersPage(server, { limit: pageFor(MEMBER_ROW_PX, height), after: room.roster_next });
    const now = store.get(roomAtom);
    if (mine !== attempt || ask !== rosterAsk || !now?.roster || now.name !== server) return;
    const have = new Set(now.roster.map((m) => m.name));
    const roster = sortMembers([...now.roster, ...page.members.filter((m) => !have.has(m.name))], now.member_order);
    store.set(roomAtom, { ...now, roster, roster_next: page.next });
    store.set(rosterMoreAtom, 'idle');
  } catch {
    if (mine === attempt && ask === rosterAsk) store.set(rosterMoreAtom, 'failed');
  }
}

async function reloadRoster(): Promise<void> {
  const room = store.get(roomAtom);
  if (!room?.roster) return;
  const server = room.name;
  const mine = attempt;
  const ask = ++rosterAsk;
  store.set(rosterMoreAtom, 'idle');
  try {
    const page = await api.groupMembersPage(server, { limit: pageFor(MEMBER_ROW_PX) });
    const now = store.get(roomAtom);
    if (mine !== attempt || ask !== rosterAsk || !now || now.name !== server) return;
    store.set(roomAtom, { ...now, roster: page.members, roster_next: page.next });
  } catch {}
}

function withinLoaded(room: GroupRoom, roster: GroupMember[], member: GroupMember): boolean {
  if (!room.roster_next) return true;
  const last = roster[roster.length - 1];
  return !last || memberOrder(room.member_order)(member, last) < 0;
}

function iHold(room: GroupRoom, me: string | null, id: string): boolean {
  if (!me || !room.mine) return false;
  const row = room.roster?.find((m) => m.name === me);
  return row ? row.roles.some((r) => r.id === id) : !!room.roster_next;
}

function withHolder(holders: GroupRoom['holders'], who: string, keeps: (id: string) => boolean, add?: string): GroupRoom['holders'] {
  if (!holders) return holders;
  const next: Record<string, string[]> = {};
  for (const [id, names] of Object.entries(holders)) {
    const kept = names.filter((name) => name !== who || keeps(id));
    if (kept.length) next[id] = kept;
  }
  if (add !== undefined && !next[add]?.includes(who)) next[add] = [...(next[add] ?? []), who];
  return next;
}

function apply(change: GroupChange): void {
  if (replaysOnLoad(change)) for (const load of loads) load.heard.push(change);
  const room = store.get(roomAtom);
  if (!room) {
    if (change.what === 'channel_renamed') hearRenameEarly(change.channel, change.name);
    return;
  }
  const me = store.get(meAtom) ?? null;
  const about = (who: string) => me !== null && who === me;
  switch (change.what) {
    case 'joined': {
      if (about(change.who)) return void loadRoom();
      const roster = room.roster ? room.roster.filter((m) => m.name !== change.who) : null;
      const came: GroupMember = { name: change.who, owner: false, avatar: change.avatar, joined: change.joined, roles: [] };
      if (roster && withinLoaded(room, roster, came)) roster.push(came);
      store.set(roomAtom, { ...room, members: change.members, roster: roster ? sortMembers(roster, room.member_order) : room.roster });
      return;
    }
    case 'left':
    case 'banned': {
      if (about(change.who)) return void loadRoom();
      const roster = room.roster ? room.roster.filter((m) => m.name !== change.who) : room.roster;
      store.set(roomAtom, { ...room, members: change.members, roster, holders: withHolder(room.holders, change.who, () => false) });
      if (change.what === 'banned') tellModLists({ what: 'banned', who: change.who, reason: change.reason });
      return;
    }
    case 'unbanned':
      tellModLists({ what: 'unbanned', who: change.who });
      return;
    case 'channel': {
      const channels = room.channels ?? [];
      if (channels.some((c) => c.name === change.channel.name)) return;
      const mine = about(change.channel.made_by ?? '');
      const can_edit = mine || room.perms.channels;
      store.set(roomAtom, { ...room, channels: [...channels, { ...change.channel, can_delete: !change.channel.home && can_edit, can_edit }] });
      findServerChat(room.name)?.emptyChannel(change.channel.name, change.channel.uid);
      if (!isVoice(change.channel)) findServerChat(room.name)?.followChannel();
      return;
    }
    case 'unchannel':
      store.set(roomAtom, {
        ...room,
        channels: (room.channels ?? []).filter((c) => c.name !== change.channel),
        roles: withoutKept(room.roles, change.channel),
        muted: room.muted?.filter((c) => c !== change.channel) ?? room.muted,
        pins: room.pins ? Object.fromEntries(Object.entries(room.pins).filter(([c]) => c !== change.channel)) : room.pins,
        voice: room.voice ? withoutVoice(room.voice, (_, c) => c === change.channel) : room.voice
      });
      findServerChat(room.name)?.emptyChannel(change.channel);
      return;
    case 'pin':
    case 'unpin':
      if (!(room.channels ?? []).some((c) => c.name === change.channel)) return;
      store.set(roomAtom, { ...room, pins: withPin(room.pins, change.channel, change.id, change.what === 'pin') });
      store.set(pinsTickAtom, store.get(pinsTickAtom) + 1);
      return;
    case 'channel_renamed':
      hearRename(room, change.channel, change.name);
      return;
    case 'channel_about':
      applyAbout(room, change.channel, change.about);
      return;
    case 'channel_cooldown':
      store.set(roomAtom, { ...room, channels: (room.channels ?? []).map((c) => (c.name === change.channel ? { ...c, cooldown: change.cooldown } : c)) });
      findServerChat(room.name)?.settleWaits({}, [{ name: change.channel, cooldown: change.cooldown }]);
      return;
    case 'channel_order':
      store.set(roomAtom, { ...room, channels: sortChannels(room.channels ?? [], change.order) });
      return;
    case 'about':
      store.set(roomAtom, { ...room, about: change.about });
      return;
    case 'title':
      if (change.slug) learnSlugs([{ name: room.name, slug: change.slug }]);
      store.set(roomAtom, { ...room, title: change.title, renamed_at: change.renamed_at, slug: change.slug ?? room.slug });
      return;
    case 'badge':
      store.set(roomAtom, { ...room, badge: change.badge, badge_changed_at: change.badge_changed_at });
      return;
    case 'tab_title':
      store.set(roomAtom, { ...room, tab_title: change.tab_title });
      return;
    case 'color':
      store.set(roomAtom, { ...room, color: change.color, text_color: change.text_color === undefined ? room.text_color : change.text_color });
      return;
    case 'access': {
      const outside = !room.mine && !room.admin && !room.shield;
      if (outside && change.public) awaitLines(room);
      store.set(roomAtom, { ...room, public: change.public });
      if (!outside) return;
      if (change.public) pickUpLines(room.name);
      else putLinesAway(room);
      void loadRoom();
      return;
    }
    case 'adult':
      store.set(roomAtom, { ...room, adult: change.adult, adult_locked: change.locked ?? room.adult_locked });
      return;
    case 'order':
      store.set(roomAtom, { ...room, member_order: change.order, roster: room.roster ? sortMembers(room.roster, change.order) : room.roster });
      if (room.roster_next) void reloadRoster();
      return;
    case 'icon':
      store.set(roomAtom, { ...room, icon: change.icon });
      return;
    case 'banner':
      store.set(roomAtom, { ...room, banner: change.banner });
      return;
    case 'role': {
      const was = room.roles.find((r) => r.id === change.role.id);
      const role = { ...change.role, channels: change.role.channels ?? was?.channels ?? [] };
      const roles = was ? room.roles.map((r) => (r.id === role.id ? role : r)) : [...room.roles, role];
      const roster =
        room.roster?.map((m) => ({ ...m, roles: m.roles.map((r) => (r.id === change.role.id ? { id: r.id, name: change.role.name, color: change.role.color } : r)) })) ??
        room.roster;
      const held = iHold(room, me, change.role.id);
      const kept = change.channels_changed ?? !sameNames(was?.channels ?? [], role.channels);
      store.set(roomAtom, { ...room, roles, roster });
      if (held || kept) void loadRoom();
      return;
    }
    case 'unrole': {
      const was = room.roles.find((r) => r.id === change.id);
      const held = iHold(room, me, change.id);
      store.set(roomAtom, {
        ...room,
        roles: room.roles.filter((r) => r.id !== change.id),
        roster: room.roster?.map((m) => ({ ...m, roles: m.roles.filter((r) => r.id !== change.id) })) ?? room.roster,
        holders: room.holders ? Object.fromEntries(Object.entries(room.holders).filter(([id]) => id !== change.id)) : room.holders
      });
      if (held || (change.channels_changed ?? (was?.channels?.length ?? 0) > 0)) void loadRoom();
      return;
    }
    case 'held':
      if (about(change.who)) return void loadRoom();
      store.set(roomAtom, {
        ...room,
        roster:
          room.roster?.map((m) => (m.name === change.who && !m.roles.some((r) => r.id === change.role.id) ? { ...m, roles: [...m.roles, change.role] } : m)) ??
          room.roster,
        holders: withHolder(room.holders, change.who, (id) => id === change.role.id, change.role.id)
      });
      return;
    case 'unheld':
      if (about(change.who)) return void loadRoom();
      store.set(roomAtom, {
        ...room,
        roster: room.roster?.map((m) => (m.name === change.who ? { ...m, roles: m.roles.filter((r) => r.id !== change.id) } : m)) ?? room.roster,
        holders: withHolder(room.holders, change.who, (id) => id !== change.id)
      });
      return;
    case 'owner': {
      if (about(change.who)) return void loadRoom();
      if (!room.roster) return;
      const row = room.roster.find((m) => m.name === change.who);
      const others = room.roster.filter((m) => m.name !== change.who);
      const moved = row ? { ...row, owner: change.owner } : null;
      const roster = moved && withinLoaded(room, others, moved) ? [...others, moved] : others;
      store.set(roomAtom, { ...room, roster: sortMembers(roster, room.member_order) });
      if (!row && change.owner && room.roster_next) void reloadRoster();
      return;
    }
    case 'owner_role':
      store.set(roomAtom, { ...room, owner_role: change.name });
      return;
    case 'timeout':
      store.set(roomAtom, { ...room, roster: room.roster?.map((m) => (m.name === change.who ? { ...m, timeout: change.until } : m)) ?? room.roster });
      if (about(change.who)) findServerChat(room.name)?.settleWaits({ timeout: change.until }, []);
      tellModLists({ what: 'timeout', who: change.who, until: change.until });
      store.set(timeoutsTickAtom, store.get(timeoutsTickAtom) + 1);
      return;
    case 'voice':
    case 'voice_left':
    case 'voice_mute': {
      const next = withVoiceChange(room, change);
      if (next) store.set(roomAtom, next);
      return;
    }
    case 'deleted':
      store.set(roomGoneAtom, true);
      return;
    case 'shield':
      return void loadRoom();
    case 'join_handled':
      if (about(change.name)) return void loadRoom();
      return;
    default:
      return;
  }
}

let heldMembers = new Set<string>();
store.sub(roomAtom, () => {
  const names = new Set((store.get(roomAtom)?.roster ?? []).map((member) => member.name));
  for (const name of heldMembers) if (!names.has(name)) releasePresence(name);
  for (const name of names) if (!heldMembers.has(name)) holdPresence(name);
  heldMembers = names;
});

onEvents((event) => {
  if (!open) return;
  if (event.type === 'group') {
    if (event.group === open) apply(event);
  } else if (event.type === 'link' && event.phase === 'open') {
    if (store.get(roomAtom)) void loadRoom();
    linesAgain.returned();
  }
});
