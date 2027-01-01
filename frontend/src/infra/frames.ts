import type { BoardCounts, BoardPostCard, BoardPostEvent, BoardPostRemoved, BoardThreadState, FeedPost } from '../contracts/model.ts';

export type Presence = 'offline' | 'online' | 'dnd';
export type PresenceChoice = 'online' | 'dnd' | 'invisible';
export type NotificationKind = 'follow' | 'dm' | 'chat' | 'mention' | 'shield' | 'friend_ask';

export interface NotificationWords {
  kind: NotificationKind;
  name: string;
  verified: boolean;
  avatar: number | null;
  at: number;
  text: string;
  session: number | null;
  actor?: string;
  channel?: string;
  sealed?: boolean;
}

export function groupTopic(name: string): string {
  return `group:${name}`;
}

export interface HeldRole {
  id: string;
  name: string;
  color: string;
}

export type GroupChange = (GroupFact | SeersSaved) & { seq?: number };

type SeersSaved = { what: 'seers_saved'; channel: string; uid?: string; roles: string[]; hidden: boolean };

type GroupFact =
  | { what: 'joined'; who: string; avatar: number | null; joined: number; members: number; has_page?: boolean | null }
  | { what: 'left'; who: string; by: 'leave' | 'kick'; members: number }
  | { what: 'banned'; who: string; reason: string; members: number }
  | { what: 'unbanned'; who: string }
  | {
      what: 'channel';
      channel: { name: string; about: string; made_by: string | null; cooldown?: number; kind?: 'text' | 'voice'; user_limit?: number; home?: boolean; uid?: string };
    }
  | { what: 'unchannel'; channel: string; uid?: string }
  | { what: 'channel_cooldown'; channel: string; cooldown: number; uid?: string }
  | { what: 'channel_renamed'; channel: string; name: string; uid?: string }
  | { what: 'channel_about'; channel: string; about: string; uid?: string }
  | { what: 'channel_order'; order: string[] }
  | { what: 'about'; about: string }
  | { what: 'title'; title: string; renamed_at: number | null; slug?: string }
  | { what: 'badge'; badge: string; badge_changed_at: number | null }
  | { what: 'tab_title'; tab_title: string | null }
  | { what: 'color'; color: string; text_color?: string | null }
  | { what: 'access'; public: boolean }
  | { what: 'adult'; adult: boolean; locked?: boolean }
  | { what: 'order'; order: string }
  | { what: 'icon'; icon: number }
  | { what: 'banner'; banner: number }
  | {
      what: 'role';
      role: HeldRole & { perms: { appearance: boolean; roles: boolean; channels: boolean; kick: boolean; ban: boolean }; channels?: string[]; cooldown?: number };
      channels_changed?: boolean;
    }
  | { what: 'timeout'; who: string; until: number | null }
  | { what: 'unrole'; id: string; channels_changed?: boolean }
  | { what: 'seers' }
  | { what: 'held'; who: string; role: HeldRole }
  | { what: 'unheld'; who: string; id: string }
  | { what: 'owner'; who: string; owner: boolean }
  | { what: 'owner_role'; name: string }
  | { what: 'pin'; channel: string; id: string }
  | { what: 'unpin'; channel: string; id: string }
  | { what: 'voice_mute'; who: string; uid: string; muted: boolean }
  | { what: 'voice'; who: string; uid: string; channel: string; muted?: boolean; avatar?: number | null; has_page?: boolean }
  | { what: 'voice_left'; who: string; uid: string; channel: string }
  | { what: 'deleted' }
  | { what: 'shield'; shield_id: string; epoch: number }
  | { what: 'epoch'; epoch: number; by: string; reason: string }
  | { what: 'rotate'; reason: string; since: number | string }
  | { what: 'wrapped'; who: string[]; epoch: number }
  | { what: 'keys_pending'; who: string[] }
  | { what: 'keepers'; keepers: string[] }
  | { what: 'sealed'; channel: string; line: unknown }
  | { what: 'sealed_delete'; channel: string; id: string }
  | { what: 'sealed_react'; channel: string; id: string; emoji: string; who: string; on: boolean }
  | { what: 'sealed_embed'; channel: string; id: string; hidden: boolean }
  | { what: 'join_request'; name: string }
  | { what: 'join_handled'; name: string; approved: boolean };

export type CallChange =
  | { what: 'ringing'; id: string; server: string; channel: string; avatar: number | null; ring: number }
  | { what: 'accepted'; id: string; server: string; channel: string; secs?: number }
  | { what: 'declined' | 'missed' | 'ended'; id: string; server: string; channel: string; secs: number | null }
  | { what: 'voice' | 'voice_left'; server: string; who: string; uid: string; channel: string };

export type ServerFrame =
  | { type: 'me'; name: string | null; presence: Presence; status: PresenceChoice }
  | { type: 'presence'; name: string; presence: Presence }
  | { type: 'renamed'; name: string; to: string }
  | {
      type: 'dm';
      id: number;
      from: string;
      to: string;
      text: string;
      at: number;
      from_id?: string;
      images?: string[];
      video?: { id: string; poster: string };
      reply?: { id: number; from?: string; text?: string; avatar?: number | null; images?: number; video?: boolean; gone?: boolean } | null;
      mentions?: string[];
      call?: unknown;
      kind?: unknown;
      mascot?: unknown;
      sealed?: unknown;
      notice?: 'shield_on' | 'shield_off' | 'shield_nudge' | null;
    }
  | { type: 'shield_keys'; name: string; user_id: string; kid: string | null }
  | { type: 'shield_unlock'; what: 'passkeys' }
  | { type: 'dm_shield_req'; from: string; to: string; by: string | null; at: number | null; state: 'pending' | 'none' | 'on' }
  | {
      type: 'shield_link';
      link_id: string;
      state: 'joined' | 'revealed' | 'sealed' | 'done' | 'gone';
      epk: string | null;
      peer: { device?: string; place?: string; at?: number; abroad?: boolean } | null;
      via?: number;
      reason?: string;
    }
  | { type: 'dm_react'; id: number; from: string; to: string; emoji: string; on: boolean }
  | { type: 'dm_embed'; id: number; from: string; to: string; embed: unknown }
  | { type: 'dm_delete'; id: number; from: string; to: string }
  | { type: 'dm_delete_many'; ids: number[]; from: string; to: string }
  | { type: 'dm_read'; name: string; peer: string; peer_id: string; id: number }
  | ({ type: 'notification'; to?: string; to_id?: string; id: number } & NotificationWords)
  | { type: 'notify_read'; name: string; id: number }
  | { type: 'notify_removed'; name: string; id: number }
  | { type: 'notify_back'; name: string; id: number; row?: NotificationWords }
  | { type: 'follows_changed'; to: string; to_id?: string; by?: number }
  | { type: 'asks_changed'; to: string; to_id?: string }
  | { type: 'chat_read'; name: string; channel: string; id?: number }
  | ({ type: 'group'; group: string } & GroupChange)
  | ({ type: 'call'; caller: string; callee: string } & CallChange)
  | ({ type: 'board_feed' } & FeedPost)
  | ({ type: 'board_post' } & BoardPostEvent)
  | ({ type: 'board_post_removed' } & BoardPostRemoved)
  | ({ type: 'board_post_card' } & BoardPostCard)
  | { type: 'board_picture_removed'; board: string; slug: string; postId: number; srcs: string[] }
  | ({ type: 'board_thread_state' } & BoardThreadState)
  | ({ type: 'board_counts' } & BoardCounts)
  | { type: 'board_list'; at: number }
  | { type: 'error'; error: string };

export type LinkPhase = 'off' | 'connecting' | 'open' | 'closed';

export function socketUrl(path: string, href: string): string {
  const u = new URL(path, href);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return u.href;
}

export interface FrameEntry {
  at: number;
  source: string;
  dir: 'in' | 'out' | 'link';
  type: string;
  text: string;
  bytes: number;
}

export const RING_SIZE = 1000;
const CLIP_AT = 2048;

export class Ring {
  private readonly buf: (FrameEntry | undefined)[] = Array.from({ length: RING_SIZE });
  private head = 0;
  count = 0;
  version = 0;

  push(entry: FrameEntry): void {
    this.buf[this.head] = entry;
    this.head = (this.head + 1) % RING_SIZE;
    this.count = Math.min(this.count + 1, RING_SIZE);
    this.version++;
  }

  at(i: number): FrameEntry | undefined {
    if (i < 0 || i >= this.count) return undefined;
    return this.buf[(this.head - 1 - i + 2 * RING_SIZE) % RING_SIZE];
  }

  toArray(): FrameEntry[] {
    const out: FrameEntry[] = [];
    for (let i = this.count - 1; i >= 0; i--) {
      const e = this.at(i);
      if (e) out.push(e);
    }
    return out;
  }

  clear(): void {
    this.buf.fill(undefined);
    this.head = 0;
    this.count = 0;
    this.version++;
  }
}

export function makeEntry(source: string, dir: FrameEntry['dir'], frame: unknown): FrameEntry {
  let text: string;
  let type = '';
  if (typeof frame === 'string') {
    text = frame;
    try {
      const parsed = JSON.parse(frame) as unknown;
      type = typeOf(parsed);
      text = JSON.stringify(redact(parsed));
    } catch {
    }
  } else {
    type = typeOf(frame);
    text = JSON.stringify(redact(frame)) ?? String(frame);
  }
  const bytes = text.length;
  if (text.length > CLIP_AT) text = `${text.slice(0, CLIP_AT)}…`;
  return { at: Date.now(), source, dir, type, text, bytes };
}

function typeOf(frame: unknown): string {
  if (!frame || typeof frame !== 'object') return typeof frame;
  const f = frame as Record<string, unknown>;
  for (const key of ['type', 'event', 'role', 'kind']) {
    if (typeof f[key] === 'string') return f[key];
  }
  if ('sdp' in f) return 'sdp';
  if ('slots' in f) return 'slots';
  return Object.keys(f)[0] ?? 'object';
}

function redact(frame: unknown): unknown {
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return frame;
  const out: Record<string, unknown> = { ...(frame as Record<string, unknown>) };
  if ('token' in out) out.token = '…';
  if ('ticket' in out) out.ticket = '…';
  if ('sealed' in out && out.sealed && typeof out.sealed === 'object') out.sealed = '…';
  if (typeof out.sdp === 'string' && out.sdp.length > 120) out.sdp = `${out.sdp.slice(0, 120)}… (${out.sdp.length} chars)`;
  return out;
}
