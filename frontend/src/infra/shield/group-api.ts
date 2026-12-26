import { type GroupBadge, keyed, linesInTime, request } from '@/infra/api';
import type { GroupWire } from '@/infra/shield/envelope';
import type { EpochWire, WrapWire } from '@/infra/shield/group-check';
import type { WireKey } from '@/infra/shield/keys';
import { tellGroupsChanged } from '@/infra/tab-return';
import type { Reaction } from '@/shared-components/reaction-list';

export type ShieldMember = { name: string; id: string; kid: string | null };

export type GroupShieldLoad = {
  shield_id: string;
  epoch: number;
  rotate_since: number | string | null;
  epochs: (EpochWire & { created_at?: number })[];
  my_wraps: WrapWire[];
  keepers: string[];
  owners: string[];
  keeper: boolean;
  members: ShieldMember[];
  pending: ShieldMember[];
  awaiting_keys: string[];
};

export type SealedLine = {
  id: string;
  from: string;
  from_id: string | null;
  verified: boolean;
  groups: GroupBadge[];
  avatar: number | null;
  oauth_verified?: boolean;
  has_page?: boolean | null;
  at: number;
  sealed: GroupWire;
  reactions: Reaction[];
  embed_hidden?: boolean;
  channel: string;
};

export type GroupInvite = {
  code: string;
  url: string;
  max_uses: number | null;
  uses: number;
  auto_approve: boolean;
  expires_at: number | null;
  revoked: boolean;
  created_at: number;
  created_by: string | null;
};

export type InvitePreview = { group: string; title: string | null; icon: number | null; members: number; auto_approve: boolean };

export type JoinRequest = {
  name: string;
  avatar: number | null;
  requested_at: number;
  invite: string | null;
  kid: string | null;
  note: string;
  ip_banned?: boolean;
  possible_alt?: boolean;
};

const g = (group: string) => `/api/groups/${encodeURIComponent(group)}`;
const c = (group: string, channel: string) => `${g(group)}/channels/${encodeURIComponent(channel)}`;
const quiet = { report: false };

export const groupApi = {
  shield: (group: string) => request<GroupShieldLoad>('GET', `${g(group)}/shield`, undefined, quiet),
  keys: (group: string) => request<WireKey[]>('GET', `${g(group)}/shield/keys`, undefined, quiet),
  flip: (group: string, body: { shield_id: string; epoch: EpochWire; wraps: WrapWire[]; keepers: string[] }) =>
    request<{ shield_id: string; epoch: number }>('POST', `${g(group)}/shield`, body, quiet),
  epoch: (group: string, body: { epoch: EpochWire; wraps: WrapWire[] }) => request<{ epoch: number }>('POST', `${g(group)}/shield/epochs`, body, quiet),
  claim: (group: string) => request<{ granted: boolean; lease_ms: number }>('POST', `${g(group)}/shield/rotation/claim`, undefined, quiet),
  wraps: (group: string, wraps: WrapWire[]) => request<null>('POST', `${g(group)}/shield/wraps`, { wraps }, quiet),
  keepers: (group: string, names: string[]) => request<{ keepers: string[] }>('PUT', `${g(group)}/keepers`, { names }),
  invites: (group: string) => request<GroupInvite[]>('GET', `${g(group)}/invites`),
  invite: (group: string, body: { max_uses?: number; expires_in_secs?: number; auto_approve?: boolean }) => request<GroupInvite>('POST', `${g(group)}/invites`, body),
  shareInvite: (group: string) => request<GroupInvite>('POST', `${g(group)}/invites/share`),
  revokeInvite: (group: string, code: string) => request<null>('DELETE', `${g(group)}/invites/${encodeURIComponent(code)}`),
  preview: (code: string) => request<InvitePreview>('GET', `/api/groups/join/${encodeURIComponent(code)}`, undefined, quiet),
  joinByCode: (code: string, note?: string) =>
    request<{ joined?: boolean; pending?: boolean }>('POST', `/api/groups/join/${encodeURIComponent(code)}`, note ? { note } : {}, quiet).finally(tellGroupsChanged),
  requests: (group: string) => request<JoinRequest[]>('GET', `${g(group)}/join-requests`),
  approve: (group: string, name: string, wraps: WrapWire[]) => request<null>('POST', `${g(group)}/join-requests/${encodeURIComponent(name)}/approve`, { wraps }),
  deny: (group: string, name: string) => request<null>('POST', `${g(group)}/join-requests/${encodeURIComponent(name)}/deny`),
  cancel: (group: string) => request<null>('DELETE', `${g(group)}/join-requests/mine`),
  send: (group: string, channel: string, body: { sealed: GroupWire; blobs: string[]; mentions: string[]; as: string }, key: string) =>
    request<SealedLine>('POST', `${c(group, channel)}/sealed`, body, { ...quiet, ...keyed(key) }),
  lines: (group: string, channel: string, query: { before?: string; after?: string; around?: string; limit: number }) => {
    const q = new URLSearchParams({ limit: String(query.limit) });
    if (query.before) q.set('before', query.before);
    if (query.after) q.set('after', query.after);
    if (query.around) q.set('around', query.around);
    return linesInTime((wait) => request<{ lines: SealedLine[]; next: string | null }>('GET', `${c(group, channel)}/sealed?${q}`, undefined, { ...quiet, ...wait }));
  },
  react: (group: string, channel: string, id: string, emoji: string, on: boolean, as: string) =>
    request<{ reactions: Reaction[] }>('PUT', `${c(group, channel)}/sealed/${encodeURIComponent(id)}/react`, { emoji, on, as }, quiet)
};
