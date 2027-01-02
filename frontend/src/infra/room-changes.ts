import type { Channel, GroupMember, GroupRole, GroupRoom } from '@/infra/api';
import type { GroupChange } from '@/infra/frames';
import { keptBy } from '@/infra/kept-by';
import { orderOf, sortMembers } from '@/infra/member-list';
import { replayVoice, withoutVoice, withVoiceChange } from '@/infra/voice-facts';

type Me = string | null;

export interface ChannelRename {
  from: string;
  to: string;
}

export const channelAfter = (name: string, renames: ChannelRename[]): string => renames.reduce((now, { from, to }) => (now === from ? to : now), name);

export function withPin(pins: Record<string, string[]> | undefined, channel: string, id: string, on: boolean): Record<string, string[]> {
  const was = pins?.[channel] ?? [];
  const now = on ? (was.includes(id) ? was : [id, ...was]) : was.filter((p) => p !== id);
  const out = { ...pins };
  if (now.length > 0) out[channel] = now;
  else delete out[channel];
  return out;
}

export function sortChannels(channels: Channel[], order: string[]): Channel[] {
  const at = new Map(order.map((name, i) => [name, i]));
  const named = channels.filter((c) => at.has(c.name)).sort((a, b) => (at.get(a.name) ?? 0) - (at.get(b.name) ?? 0));
  return [...named, ...channels.filter((c) => !at.has(c.name))];
}

const leavesOut = (room: GroupRoom, order: string[]): boolean => (room.channels ?? []).some((c) => !order.includes(c.name));

export function withoutKept(roles: GroupRole[], channel: string): GroupRole[] {
  return roles.map((role) => (role.channels?.includes(channel) ? { ...role, channels: role.channels.filter((c) => c !== channel) } : role));
}

export function hiddenWithout(room: GroupRoom, id: string): Channel[] | undefined {
  const left = new Set(room.roles.flatMap((role) => (role.id === id ? [] : (role.channels ?? []))));
  const alone = new Set((room.roles.find((role) => role.id === id)?.channels ?? []).filter((name) => !left.has(name)));
  return alone.size === 0 ? room.channels : room.channels?.map((c) => (alone.has(c.name) ? { ...c, hidden: true } : c));
}

export function takenByAnother(channels: Channel[] | undefined, name: string, uid: string | undefined): boolean {
  const held = channels?.find((c) => c.name === name)?.uid;
  return !!uid && !!held && held !== uid;
}

export interface EarlyChannel {
  made: Extract<GroupChange, { what: 'channel' }>;
  behind: string;
}

export function waitsForName(channels: Channel[] | undefined, change: GroupChange, early: EarlyChannel[]): boolean {
  if (change.what !== 'channel' || !takenByAnother(channels, change.channel.name, change.channel.uid)) return false;
  const behind = channels?.find((c) => c.name === change.channel.name)?.uid;
  if (behind) early.push({ made: change, behind });
  return true;
}

export function takeFreed(change: GroupChange, early: EarlyChannel[]): GroupChange[] {
  if ((change.what !== 'unchannel' && change.what !== 'channel_renamed') || !change.uid) return [];
  const { uid } = change;
  const waiting = early.splice(0).filter(({ made }) => made.channel.uid !== uid);
  early.push(...waiting.filter(({ behind }) => behind !== uid));
  return waiting.filter(({ behind }) => behind === uid).map(({ made }) => made);
}

const ASIDE = '~';

export function missedRenames(was: Channel[], now: Channel[], shown: string): ChannelRename[] {
  const names = new Map(now.map((c) => [c.uid, c.name]));
  const steps: ChannelRename[] = [];
  let left = was.flatMap(({ uid, name }) => {
    const to = uid && names.get(uid);
    return to && to !== name ? [{ from: name, to }] : [];
  });
  while (left.length > 0) {
    const held = new Set(left.map(({ from }) => from));
    const free = left.filter(({ to }) => !held.has(to));
    steps.push(...free);
    left = left.filter(({ to }) => held.has(to));
    if (free.length > 0) continue;
    const aside = left.find(({ from }) => from !== shown);
    if (!aside) break;
    steps.push({ from: aside.from, to: ASIDE });
    left = left.map((one) => (one === aside ? { from: ASIDE, to: one.to } : one));
  }
  return steps;
}

export function withAbout(room: GroupRoom, fact: { channel: string; about: string; uid?: string }): GroupRoom {
  const { about } = fact;
  const channels = room.channels ?? [];
  if (!channels.some((c) => isIts(c, fact) && c.about !== about)) return room;
  return { ...room, channels: channels.map((c) => (isIts(c, fact) ? { ...c, about } : c)) };
}

function withinLoaded(room: GroupRoom, member: GroupMember): boolean {
  if (!room.roster_next) return true;
  const [owner, micros, name = ''] = room.roster_next.split('.');
  if (member.owner !== (owner === '1')) return member.owner;
  const order = orderOf(room.member_order);
  if (order === 'name') return member.name <= name;
  const later = (member.joined ?? 0) - Math.round(Number(micros) / 1e6);
  return order === 'newest' ? later >= 0 : later <= 0;
}

export type MemberNews = ReadonlyMap<string, 'left' | 'banned' | 'unbanned' | 'demoted'>;

const rowOf = (room: GroupRoom, name: string): GroupMember | undefined => room.roster?.find((member) => member.name === name);

export const wasBanned = (name: string, news: MemberNews): boolean => ['banned', 'unbanned'].includes(news.get(name) ?? '');

export const isUnbanned = (room: GroupRoom, name: string, news: MemberNews): boolean => news.get(name) === 'unbanned' || rowOf(room, name) !== undefined;

export function memberGone(room: GroupRoom, member: GroupMember, news: MemberNews): boolean {
  if (!room.roster || rowOf(room, member.name)) return false;
  const last = news.get(member.name);
  return last === 'left' || wasBanned(member.name, news) || (withinLoaded(room, member) && withinLoaded(room, { ...member, owner: false }));
}

const isRunning = ({ timeout }: GroupMember, now: number): boolean => (timeout ?? 0) * 1000 > now;

export const nextEnd = (room: GroupRoom, now: number): number => Math.min(...(room.roster ?? []).filter((member) => isRunning(member, now)).map(({ timeout }) => (timeout ?? 0) * 1000));

export type Mark = 'timeout' | 'owner' | 'plain' | { role: string } | { lacksRole: string } | { timeoutWas: number | null };

export function markGone(room: GroupRoom, name: string, mark: Mark, news: MemberNews, now: number): boolean {
  const row = rowOf(room, name);
  if (!row) return mark === 'owner' && news.get(name) === 'demoted';
  if (mark === 'owner') return !row.owner;
  if (mark === 'plain') return row.owner;
  if (mark === 'timeout') return !isRunning(row, now);
  if ('timeoutWas' in mark) return isRunning(row, now) && row.timeout !== mark.timeoutWas;
  return 'role' in mark ? !row.roles.some(({ id }) => id === mark.role) : row.roles.some(({ id }) => id === mark.lacksRole);
}

export type Power = 'kick' | 'ban' | 'roles';

export const isAbove = (room: GroupRoom, name: string): boolean => !room.owner && rowOf(room, name)?.owner === true;

export type ModFact = { what: 'timeout'; who: string; until: number | null } | { what: 'banned'; who: string; reason: string } | { what: 'unbanned'; who: string };
type HeardFact = ModFact & { seq?: number };
export type ModNews = ReadonlyMap<string, HeardFact>;

const factKey = (what: ModFact['what'], who: string): string => `${what === 'timeout' ? 'timeout' : 'ban'} ${who}`;

export function withModNews(news: ModNews, fact: HeardFact): ModNews {
  const key = factKey(fact.what, fact.who);
  return (news.get(key)?.seq ?? -1) > (fact.seq ?? Infinity) ? news : new Map(news).set(key, fact);
}

function heardSince(was: ModNews, now: ModNews, what: ModFact['what'], who: string): HeardFact | undefined {
  const fact = now.get(factKey(what, who));
  return fact === was.get(factKey(what, who)) ? undefined : fact;
}

export interface Unlisted {
  name: string;
  until?: number;
  news: ModNews;
  reads: number;
}

export function timeoutEnd({ name, until, news }: Unlisted, now: ModNews): number {
  if (until === undefined) return Infinity;
  const fact = heardSince(news, now, 'timeout', name);
  return ((fact?.what === 'timeout' ? fact.until : until) ?? 0) * 1000;
}

export const isBannedAnew = (was: ModNews, now: ModNews, name: string): boolean => heardSince(was, now, 'banned', name)?.what === 'banned';

export const wasBannedSince = ({ name, until, news }: Unlisted, now: ModNews): boolean => until === undefined && isBannedAnew(news, now, name);

export const withTimeoutSeen = (was: ModNews, now: ModNews, who: string, until: number | null): ModNews => (heardSince(was, now, 'timeout', who) ? now : withModNews(now, { what: 'timeout', who, until }));

export function withMemberNews(news: MemberNews, change: GroupChange): MemberNews {
  if (change.what === 'left' || change.what === 'banned' || change.what === 'unbanned') return new Map(news).set(change.who, change.what);
  if (change.what !== 'joined' && change.what !== 'owner') return news;
  if (change.what === 'owner' && !change.owner) return new Map(news).set(change.who, 'demoted');
  return new Map([...news].filter(([name]) => name !== change.who));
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

const isMe = (who: string, me: Me): boolean => me !== null && who === me;

export const isOutside = (room: GroupRoom): boolean => !room.mine && !room.admin && !room.shield;

type Counter = Pick<Channel, 'save_seq' | 'name_seq' | 'field_seqs'>;

export type RoomField = 'about' | 'tab_title' | 'color' | 'title' | 'badge' | 'owner_role' | `role:${string}` | `ban:${string}`;
export type ChannelField = 'name' | 'about' | 'cooldown' | 'seers';

const CHANNEL_FIELDS: Partial<Record<GroupChange['what'], ChannelField>> = { channel_renamed: 'name', channel_about: 'about', channel_cooldown: 'cooldown', seers_saved: 'seers' };

export const banField = (who: string): RoomField => `ban:${who.toLowerCase()}`;

function roomField(change: GroupChange): RoomField | null {
  switch (change.what) {
    case 'about':
    case 'tab_title':
    case 'color':
    case 'title':
    case 'badge':
    case 'owner_role':
      return change.what;
    case 'role':
      return `role:${change.role.id}`;
    case 'banned':
    case 'unbanned':
      return banField(change.who);
    default:
      return null;
  }
}

const readAt = (held: Counter | undefined, field: string): number | undefined => held?.save_seq ?? (field === 'name' ? held?.name_seq : undefined);

const countOf = (held: Counter, field: string): number => Math.max(readAt(held, field) ?? -1, held.field_seqs?.[field] ?? -1);

const counted = <T extends Counter>(held: T, field: string, seq: number): T => ({ ...held, field_seqs: { ...held.field_seqs, [field]: Math.max(countOf(held, field), seq) } });

export const seenOf = (held: Counter | undefined, field: RoomField | ChannelField): number | undefined => (held === undefined || readAt(held, field) === undefined ? undefined : countOf(held, field));

export const isIts = (channel: Channel, { uid, channel: name }: { uid?: string; channel: string }): boolean => (uid && channel.uid ? channel.uid === uid : channel.name === name);

function toldOf(room: GroupRoom, change: GroupChange): Channel | undefined {
  if (change.what === 'channel_renamed') return room.channels?.find((c) => isIts(c, { uid: change.uid, channel: change.name }));
  return change.what === 'channel_about' || change.what === 'channel_cooldown' || change.what === 'seers_saved' ? room.channels?.find((c) => isIts(c, change)) : undefined;
}

export function isOlder(room: GroupRoom, change: GroupChange): boolean {
  const ofChannel = CHANNEL_FIELDS[change.what];
  const field = ofChannel ?? roomField(change);
  const held = ofChannel ? toldOf(room, change) : room;
  return change.seq !== undefined && field !== null && held !== undefined && change.seq < countOf(held, field);
}

export function withSeq(room: GroupRoom, change: GroupChange): GroupRoom {
  const { seq } = change;
  if (seq === undefined) return room;
  const ofChannel = CHANNEL_FIELDS[change.what];
  const channel = toldOf(room, change);
  if (ofChannel) {
    if (!channel || (change.what === 'channel_renamed' && channel.name !== change.name)) return room;
    return { ...room, channels: room.channels?.map((c) => (c === channel ? counted(c, ofChannel, seq) : c)) };
  }
  const field = roomField(change);
  return field === null ? room : counted(room, field, seq);
}

export const isBeforeRead = ({ save_seq }: GroupRoom, { seq }: GroupChange): boolean => seq !== undefined && save_seq !== undefined && seq < save_seq;

export const withGroupChange = (room: GroupRoom, change: GroupChange, me: Me): GroupRoom =>
  (change.what === 'banned' ? isBeforeRead : isOlder)(room, change) ? room : withSeq(withFact(room, change, me), change);

function withFact(room: GroupRoom, change: GroupChange, me: Me): GroupRoom {
  switch (change.what) {
    case 'joined': {
      if (isMe(change.who, me)) return room;
      const came: GroupMember = { name: change.who, owner: false, avatar: change.avatar, joined: change.joined, roles: [], ...(typeof change.has_page === 'boolean' && { has_page: change.has_page }) };
      const adds = room.roster && !room.roster.some((m) => m.name === change.who) && withinLoaded(room, came);
      return { ...room, members: change.members, roster: adds ? sortMembers([...room.roster!, came], room.member_order) : room.roster };
    }
    case 'left':
    case 'banned':
      if (isMe(change.who, me)) return room;
      return {
        ...room,
        members: change.members,
        roster: room.roster ? room.roster.filter((m) => m.name !== change.who) : room.roster,
        holders: withHolder(room.holders, change.who, () => false)
      };
    case 'channel': {
      const channels = room.channels ?? [];
      if (channels.some((c) => c.name === change.channel.name)) return room;
      const can_edit = isMe(change.channel.made_by ?? '', me) || room.perms.channels;
      const unsaved = room.save_seq !== undefined && room.perms.channels && { save_seq: 0 };
      return { ...room, channels: [...channels, { ...change.channel, can_delete: !change.channel.home && can_edit, can_edit, ...unsaved }] };
    }
    case 'unchannel':
      if (takenByAnother(room.channels, change.channel, change.uid)) return room;
      return {
        ...room,
        channels: (room.channels ?? []).filter((c) => c.name !== change.channel),
        roles: withoutKept(room.roles, change.channel),
        muted: room.muted?.filter((c) => c !== change.channel) ?? room.muted,
        pins: room.pins ? Object.fromEntries(Object.entries(room.pins).filter(([c]) => c !== change.channel)) : room.pins,
        voice: room.voice ? withoutVoice(room.voice, (_, c) => c === change.channel) : room.voice
      };
    case 'pin':
    case 'unpin':
      if (!(room.channels ?? []).some((c) => c.name === change.channel)) return room;
      return { ...room, pins: withPin(room.pins, change.channel, change.id, change.what === 'pin') };
    case 'channel_about':
      return withAbout(room, change);
    case 'channel_cooldown':
      return { ...room, channels: (room.channels ?? []).map((c) => (isIts(c, change) ? { ...c, cooldown: change.cooldown } : c)) };
    case 'seers_saved': {
      const { name } = toldOf(room, change) ?? {};
      if (name === undefined) return room;
      return { ...room, channels: room.channels?.map((c) => (c.name === name ? { ...c, hidden: change.hidden } : c)), roles: keptBy(room.roles, name, change.roles) };
    }
    case 'channel_order':
      if (leavesOut(room, change.order)) return room;
      return { ...room, channels: sortChannels(room.channels ?? [], change.order) };
    case 'about':
      return { ...room, about: change.about };
    case 'title':
      return { ...room, title: change.title, renamed_at: change.renamed_at, slug: change.slug ?? room.slug };
    case 'badge':
      return { ...room, badge: change.badge, badge_changed_at: change.badge_changed_at };
    case 'tab_title':
      return { ...room, tab_title: change.tab_title };
    case 'color':
      return { ...room, color: change.color, text_color: change.text_color === undefined ? room.text_color : change.text_color };
    case 'access':
      return { ...room, public: change.public };
    case 'adult':
      return { ...room, adult: change.adult, adult_locked: change.locked ?? room.adult_locked };
    case 'order':
      return { ...room, member_order: change.order, roster: room.roster ? sortMembers(room.roster, change.order) : room.roster };
    case 'icon':
      return { ...room, icon: change.icon };
    case 'banner':
      return { ...room, banner: change.banner };
    case 'role': {
      const was = room.roles.find((r) => r.id === change.role.id);
      const role = { ...change.role, channels: change.role.channels ?? was?.channels ?? [] };
      return {
        ...room,
        roles: was ? room.roles.map((r) => (r.id === role.id ? role : r)) : [...room.roles, role],
        roster:
          room.roster?.map((m) => ({
            ...m,
            roles: m.roles.map((r) => (r.id === change.role.id ? { id: r.id, name: change.role.name, color: change.role.color } : r))
          })) ?? room.roster
      };
    }
    case 'unrole':
      return {
        ...room,
        channels: hiddenWithout(room, change.id),
        roles: room.roles.filter((r) => r.id !== change.id),
        roster: room.roster?.map((m) => ({ ...m, roles: m.roles.filter((r) => r.id !== change.id) })) ?? room.roster,
        holders: room.holders ? Object.fromEntries(Object.entries(room.holders).filter(([id]) => id !== change.id)) : room.holders
      };
    case 'held':
      if (isMe(change.who, me)) return room;
      return {
        ...room,
        roster:
          room.roster?.map((m) => (m.name === change.who && !m.roles.some((r) => r.id === change.role.id) ? { ...m, roles: [...m.roles, change.role] } : m)) ??
          room.roster,
        holders: withHolder(room.holders, change.who, (id) => id === change.role.id, change.role.id)
      };
    case 'unheld':
      if (isMe(change.who, me)) return room;
      return {
        ...room,
        roster: room.roster?.map((m) => (m.name === change.who ? { ...m, roles: m.roles.filter((r) => r.id !== change.id) } : m)) ?? room.roster,
        holders: withHolder(room.holders, change.who, (id) => id !== change.id)
      };
    case 'owner': {
      if (isMe(change.who, me) || !room.roster) return room;
      const row = room.roster.find((m) => m.name === change.who);
      const others = room.roster.filter((m) => m.name !== change.who);
      const moved = row ? { ...row, owner: change.owner } : null;
      const roster = moved && withinLoaded(room, moved) ? [...others, moved] : others;
      return { ...room, roster: sortMembers(roster, room.member_order) };
    }
    case 'owner_role':
      return { ...room, owner_role: change.name };
    case 'timeout':
      return { ...room, roster: room.roster?.map((m) => (m.name === change.who ? { ...m, timeout: change.until } : m)) ?? room.roster };
    case 'voice':
    case 'voice_left':
    case 'voice_mute':
      return withVoiceChange(room, change) ?? room;
    case 'epoch':
      return room.shield ? { ...room, shield: { ...room.shield, epoch: change.epoch, rotate_since: null } } : room;
    case 'rotate':
      return room.shield ? { ...room, shield: { ...room.shield, rotate_since: change.since ?? Date.now() } } : room;
    case 'keepers':
      return room.shield ? { ...room, shield: { ...room.shield, keepers: change.keepers, keeper: room.owner || (me !== null && change.keepers.includes(me)) } } : room;
    default:
      return room;
  }
}

function sameNames(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((name) => b.includes(name));
}

function iHold(room: GroupRoom, me: Me, id: string): boolean {
  if (!me || !room.mine) return false;
  const row = room.roster?.find((m) => m.name === me);
  return row ? row.roles.some((r) => r.id === id) : !!room.roster_next;
}

export function mustAsk(room: GroupRoom, change: GroupChange, me: Me): 'room' | 'roster' | null {
  const orNot = (yes: boolean) => (yes ? ('room' as const) : null);
  switch (change.what) {
    case 'joined':
    case 'left':
    case 'banned':
    case 'held':
    case 'unheld':
      return orNot(isMe(change.who, me));
    case 'join_request':
    case 'join_handled':
      return orNot(isMe(change.name, me));
    case 'shield':
    case 'seers':
      return 'room';
    case 'channel_order':
      return orNot(leavesOut(room, change.order));
    case 'access':
      return orNot(isOutside(room));
    case 'role': {
      const kept = room.roles.find((r) => r.id === change.role.id)?.channels ?? [];
      return orNot(iHold(room, me, change.role.id) || (change.channels_changed ?? !sameNames(kept, change.role.channels ?? kept)));
    }
    case 'unrole': {
      const kept = room.roles.find((r) => r.id === change.id)?.channels ?? [];
      return orNot(iHold(room, me, change.id) || (change.channels_changed ?? kept.length > 0));
    }
    case 'order':
      return room.roster_next ? 'roster' : null;
    case 'owner':
      if (isMe(change.who, me)) return 'room';
      return change.owner && room.roster_next && room.roster && !room.roster.some((m) => m.name === change.who) ? 'roster' : null;
    default:
      return null;
  }
}

export function replayChanges(answer: GroupRoom, heard: GroupChange[], me: Me, early: EarlyChannel[]): { room: GroupRoom; asks: Set<'room' | 'roster'> } {
  const asks = new Set<'room' | 'roster'>();
  let room = answer;
  const left = heard.slice(heard.findLastIndex((one) => one.what === 'channel_renamed') + 1);
  for (let change = left.shift(); change; change = left.shift()) {
    if (change.what === 'voice' || change.what === 'voice_left' || change.what === 'voice_mute') continue;
    if (waitsForName(room.channels, change, early)) continue;
    left.unshift(...takeFreed(change, early));
    const ask = mustAsk(room, change, me);
    if (ask) asks.add(ask);
    room = withGroupChange(room, change, me);
  }
  return { room: replayVoice(room, heard), asks };
}

export function replayMembers(answer: GroupRoom, heard: GroupChange[], me: Me): { room: GroupRoom; again: boolean } {
  let list = answer;
  let again = false;
  for (const change of heard) {
    if (mustAsk(list, change, me) === 'roster') again = true;
    list = withGroupChange(list, change, me);
  }
  return { room: { ...answer, roster: list.roster }, again };
}
