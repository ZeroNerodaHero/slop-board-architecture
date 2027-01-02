export const MAIN_SITE = 'https://nodentity.xyz';

export type Editing = 'on' | 'off' | 'unconfigured';

export interface GitHubUser {
  login: string;
  avatar_url: string;
  id: number;
}

export type Level = 'none' | 'view' | 'edit';

export const LEVELS: Level[] = ['none', 'view', 'edit'];

export interface Me {
  user: string | null;
  github: GitHubUser | null;
  editing: Editing;
  standalone?: boolean;
  account?: { username: string; admin: Level; stats: Level } | null;
  level?: Level;
  manager?: boolean;
}

export interface UserRow {
  id: string;
  name: string;
  created_at: string;
  providers: string[];
  last_active: string | null;
  here: boolean;
  avatar: number | null;
}

export interface SiteStats {
  online: number;
  voice: number | null;
}

export interface GroupRow {
  name: string;
  title: string | null;
  tag: number | null;
  badge: string;
  color: string;
  created_at: string;
  public: boolean;
  adult: boolean;
  members: number;
  owners: string[];
  icon: number | null;
}

export function avatarUrl(name: string, version: number | null): string | null {
  return version == null ? null : `${MAIN_SITE}/api/users/${encodeURIComponent(name)}/avatar?v=${version}`;
}

export function groupIconUrl(name: string, version: number | null): string | null {
  return version == null ? null : `${MAIN_SITE}/api/groups/${encodeURIComponent(name)}/icon?v=${version}`;
}

export interface Role {
  id: string;
  name: string;
  color: string;
}

export interface Membership {
  name: string;
  title: string | null;
  badge: string;
  color: string;
  icon: number | null;
  owner: boolean;
  primary: boolean;
  joined_at: string;
  roles: Role[];
}

export interface AuditLine {
  at: string;
  actor: string;
  action: string;
  group?: string;
  role?: string;
  from?: number | null;
  to?: number | null;
}

export type AuditKind = 'cap' | 'login' | 'accounts';

export interface AuditEntry {
  id: number;
  at?: string;
  actor?: string;
  action?: string;
  target_id?: string;
  target_name?: string;
  group?: string;
  from?: number | null | { admin?: Level; stats?: Level };
  to?: number | null | { admin?: Level; stats?: Level };
  default?: number;
  owned?: number;
  username?: string;
  admin_id?: string;
  attempt?: string;
  reason?: string;
  github?: string;
  github_id?: number;
  site?: 'admin' | 'stats';
  path?: string;
  body?: unknown;
}

export interface AccountRow {
  id: string;
  username: string;
  admin: Level;
  stats: Level;
  created_at: string;
  created_by: string;
  last_login_at: string | null;
  password_set_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
}

export interface SharedLogin {
  username: string;
  site: 'admin' | 'stats';
  admin: Level;
  stats: Level;
}

export interface GitHubAdmin {
  id: number;
  login: string | null;
  avatar_url: string | null;
  admin: Level;
  stats: Level | 'unknown';
  last_login_at: string | null;
}

export interface AccountList {
  rows: AccountRow[];
  shared: SharedLogin[];
  github?: GitHubAdmin[];
  me: string | null;
}

export interface Made {
  id: string;
  username: string;
  password: string | null;
}

export interface AuditPage {
  rows: AuditEntry[];
  more: boolean;
  actors: string[];
}

export const AUDIT_EVENT = 'admin:audit';

export interface UserDetail {
  user: {
    id: string;
    name: string;
    bio: string;
    status: string;
    created_at: string;
    renamed_at: string | null;
    last_seen: string | null;
    avatar: number | null;
    groups_cap: number | null;
  };
  groups_cap_default: number;
  owned_groups: number;
  oauth: { provider: string; display_name: string | null; email: string | null; linked_at: string }[];
  primary: string | null;
  groups: Membership[];
  bans: { group: string; reason: string; at: string; by: string | null }[];
  timeouts: { group: string; until: string; reason: string }[];
  counts: { messages: number; dms_sent: number; dms_received: number; followers: number; following: number; groups: number };
  audit: AuditLine[];
}

export interface GroupMember {
  id: string;
  name: string;
  avatar: number | null;
  owner: boolean;
  primary: boolean;
  joined_at: string;
  roles: Role[];
}

export interface GroupDetail {
  group: {
    name: string;
    title: string | null;
    tag: number | null;
    badge: string;
    color: string;
    created_at: string;
    public: boolean;
    adult: boolean;
    tab_title: string | null;
    icon: number | null;
  };
  owners: { id: string; name: string; avatar: number | null }[];
  counts: {
    members: number;
    owners: number;
    primaries: number;
    joined_week: number;
    text_channels: number;
    voice_channels: number;
    messages: number;
    messages_day: number;
    messages_week: number;
    posters_week: number;
    emotes: number;
    roles: number;
    bans: number;
    timeouts: number;
  };
  last_message: string | null;
  messages_capped: boolean;
  members: GroupMember[];
  members_capped: boolean;
  channels: { name: string; kind: string; created_at: string; messages: number; last_at: string | null }[];
  roles: (Role & { members: number })[];
  emotes: { id: string; name: string; created_at: string; by: string | null }[];
}

export function emoteUrl(id: string): string {
  return `${MAIN_SITE}/api/emotes/${encodeURIComponent(id)}`;
}

export interface Page<T> {
  rows: T[];
  page: number;
  more: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly need: string | null
  ) {
    super(message);
  }
}

function fallbackError(status: number): string {
  if (status === 502 || status === 503 || status === 504) return 'admin is not answering';
  if (status === 413) return 'file too big';
  if (status === 429) return 'too many tries, wait a bit';
  return 'something went wrong';
}

export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error ?? fallbackError(res.status), res.status, body?.need ?? null);
  if (body === null) throw new ApiError(fallbackError(502), res.status, null);
  return body as T;
}

export const getMe = () => call<Me>('/api/me');
export const logIn = (username: string, password: string) => call<Me>('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
export const logOut = () => call<void>('/api/logout', { method: 'POST' });
export const gitHubLogOut = () => call<void>('/api/github/logout', { method: 'POST' });
export const GITHUB_START = '/api/github/start';
export const searchUsers = (q: string, page: number) => call<Page<UserRow>>(`/api/users?${new URLSearchParams({ q, page: String(page) })}`);
export const searchGroups = (q: string, page: number) => call<Page<GroupRow>>(`/api/groups?${new URLSearchParams({ q, page: String(page) })}`);
export const getUser = (id: string) => call<UserDetail>(`/api/users/${encodeURIComponent(id)}`);
export const setGroupsCap = (id: string, cap: number | null) =>
  call<{ groups_cap: number | null; default: number }>(`/api/users/${encodeURIComponent(id)}/groups-cap`, { method: 'PUT', body: JSON.stringify({ cap }) }).finally(() =>
    window.dispatchEvent(new Event(AUDIT_EVENT))
  );
export const getAudit = (q: { before?: number; actor?: string; kind?: AuditKind }) => {
  const p = new URLSearchParams();
  if (q.before) p.set('before', String(q.before));
  if (q.actor) p.set('actor', q.actor);
  if (q.kind) p.set('kind', q.kind);
  return call<AuditPage>(`/api/audit?${p}`);
};
export const getSite = () => call<SiteStats>('/api/site');
const audited = <T,>(p: Promise<T>) => p.finally(() => window.dispatchEvent(new Event(AUDIT_EVENT)));
const account = (id: string) => `/api/accounts/${encodeURIComponent(id)}`;
export const listAccounts = () => call<AccountList>('/api/accounts');
export const addAccount = (username: string, password: string, admin: Level, stats: Level) =>
  audited(call<Made>('/api/accounts', { method: 'POST', body: JSON.stringify({ username, password: password || null, admin, stats }) }));
export const setLevels = (id: string, admin: Level, stats: Level) => audited(call<{ id: string; admin: Level; stats: Level }>(`${account(id)}/levels`, { method: 'PUT', body: JSON.stringify({ admin, stats }) }));
export const resetAccount = (id: string, password: string) => audited(call<Made>(`${account(id)}/password`, { method: 'POST', body: JSON.stringify({ password: password || null }) }));
export const removeAccount = (id: string) => audited(call<{ id: string; revoked: boolean }>(`${account(id)}/remove`, { method: 'POST' }));
export const changePassword = (old: string, next: string, confirm: string) =>
  audited(call<{ user: string }>('/api/account/password', { method: 'POST', body: JSON.stringify({ old, new: next, confirm }) }));
export const getGroup = (name: string) => call<GroupDetail>(`/api/groups/${encodeURIComponent(name)}`);

export type Range = '24h' | '7d' | '30d';

export type CountedKey = 'signups' | 'groups' | 'joins' | 'follows' | 'links' | 'channels' | 'emotes' | 'bans';

export interface Overview {
  range: Range;
  start: number;
  step: number;
  n: number;
  series: Record<CountedKey, number[]>;
  cumulative: Record<'signups' | 'groups' | 'joins' | 'follows' | 'channels' | 'emotes', number[]>;
  messages: { per: number[]; channels: number; floor: boolean } | null;
  totals: {
    users: number;
    groups: number;
    joins: number;
    follows: number;
    dms: number;
    messages: number;
    active_24h: number;
    active_7d: number;
    channels: number;
    emotes: number;
  };
}

export const getOverview = (range: Range) => call<Overview>(`/api/overview?${new URLSearchParams({ range, tz: String(-new Date().getTimezoneOffset()) })}`);

export interface BoardFields {
  title: string;
  description: string;
  belong: string;
  dont: string;
  note: string;
  hue: number;
  slots: number;
  bumpLimit: number;
  postMax: number;
  strictSfw: boolean;
  autoArchive: boolean;
  siteModsOnly: boolean;
  category: string;
}

export interface Board extends BoardFields {
  slug: string;
  threads: number;
  position: number;
  archivedAt: number | null;
}

export interface BoardThread {
  slug: string;
  subject: string;
  replies: number;
  images: number;
  bumpedAt: number;
  createdAt: number;
  sticky: boolean;
  locked: boolean;
  sunk: boolean;
  archivedAt: number | null;
  archiveReason: 'cap' | 'end' | 'admin' | null;
}

export interface BoardPost {
  id: number;
  anon: string | null;
  text: string | null;
  author: string | null;
  at: number | null;
  images: string[];
  audio: boolean;
  file: 'pdf' | 'text' | 'video' | null;
  removedImages?: string[];
  covers?: Record<string, string>;
}

export interface RemovedPost {
  id: number;
  removedBy: string | null;
  removedAt: number;
}

export interface BoardBan {
  id: string;
  user: string | null;
  posterHashPrefix: string;
  netHashPrefix: string | null;
  expiresAt: number | null;
  createdAt: number;
  reason: string;
}

export type BanScope = 'poster' | 'net';

export type BanAsk = ({ user: string } | { postId: number; scope: BanScope[] }) & { reason?: string; expiresAt?: number };

export interface NewsItem {
  id: string;
  slug: string;
  title: string;
  body: string;
  publishedAt: number | null;
  actor: string;
  createdAt: number;
  images?: NewsImage[];
}

export interface NewsImage {
  id: string;
  width: number;
  height: number;
}

export interface NewsFields {
  title: string;
  body: string;
  publish: boolean;
  images?: string[];
}

export interface BoardUpload {
  id: string;
  kind: 'image' | 'audio' | 'pdf' | 'text' | 'video';
  createdAt: number;
  board: string | null;
  thread: string | null;
  post: number | null;
  removed: boolean;
  poster?: string | null;
  cover?: string | null;
  bytes?: number | null;
  name?: string | null;
}

export type ThreadFlag = 'sticky' | 'lock' | 'sink';

const boards = <T,>(path: string, init?: RequestInit) => call<T>(`/api/boards-admin/${path}`, init);
const boardWrite = <T = void,>(method: string, path: string, body?: unknown) =>
  audited(boards<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
const boardApi = (slug: string) => `boards/${encodeURIComponent(slug)}`;
const threadPath = (slug: string, thread: string) => `${boardApi(slug)}/threads/${encodeURIComponent(thread)}`;

export const listBoards = () => boards<{ boards: Board[] }>('boards');
export const createBoard = (b: BoardFields & { slug: string }) => boardWrite<{ slug: string }>('POST', 'boards', b);
export const patchBoard = (slug: string, b: Partial<BoardFields>) => boardWrite('PATCH', boardApi(slug), b);
export const archiveBoard = (slug: string) => boardWrite('POST', `${boardApi(slug)}/archive`);
export const restoreBoard = (slug: string) => boardWrite('POST', `${boardApi(slug)}/restore`);
export const setBoardOrder = (slugs: string[]) => boardWrite('PUT', 'board-order', { slugs });
export const listThreads = (slug: string, page: number) => boards<Page<BoardThread>>(`${boardApi(slug)}/threads?page=${page}`);
export const closeThread = (slug: string, thread: string) => boardWrite('DELETE', threadPath(slug, thread));
export const restoreThread = (slug: string, thread: string) => boardWrite('POST', `${threadPath(slug, thread)}/restore`);
export const flagThread = (slug: string, thread: string, flag: ThreadFlag, on: boolean) => boardWrite('POST', `${threadPath(slug, thread)}/${flag}`, { on });
export const listPosts = (slug: string, thread: string, page: number) => boards<Page<BoardPost | RemovedPost>>(`${threadPath(slug, thread)}/posts?page=${page}`);
export const listBans = (page: number) => boards<Page<BoardBan>>(`board-bans?page=${page}`);
export const addBan = (b: BanAsk) => boardWrite<{ id: string }>('POST', 'board-bans', b);
export const liftBan = (id: string) => boardWrite('DELETE', `board-bans/${encodeURIComponent(id)}`);
export const listNews = (page: number) => boards<Page<NewsItem>>(`news?page=${page}`);
export const addNews = (n: NewsFields & { slug: string }) => boardWrite<{ id: string }>('POST', 'news', n);
export const patchNews = (id: string, n: Partial<NewsFields>) => boardWrite('PATCH', `news/${encodeURIComponent(id)}`, n);
export const deleteNews = (id: string) => boardWrite('DELETE', `news/${encodeURIComponent(id)}`);
export const newsImageUrl = (id: string) => `/api/boards-admin/news-images/${encodeURIComponent(id)}`;

const sendPicture = (file: Blob, onProgress: (share: number) => void, signal: AbortSignal) =>
  new Promise<NewsImage>((done, fail) => {
    const ask = new XMLHttpRequest();
    const lost = () => fail(new ApiError('upload failed', ask.status, null));
    ask.open('POST', '/api/boards-admin/news-images');
    ask.responseType = 'json';
    ask.setRequestHeader('content-type', file.type || 'application/octet-stream');
    ask.upload.onprogress = (e) => onProgress(e.lengthComputable ? e.loaded / e.total : 0);
    ask.onload = () => {
      const said = ask.response as (Partial<NewsImage> & { error?: string; need?: ApiError['need'] }) | null;
      if (ask.status === 201 && said?.id && said.width && said.height) done({ id: said.id, width: said.width, height: said.height });
      else fail(new ApiError(said?.error ?? fallbackError(ask.status), ask.status, said?.need ?? null));
    };
    ask.onerror = lost;
    ask.onabort = lost;
    signal.addEventListener('abort', () => ask.abort(), { once: true });
    ask.send(file);
  });

export const addNewsImage = (file: Blob, onProgress: (share: number) => void, signal: AbortSignal) => audited(sendPicture(file, onProgress, signal));
export const listUploads = (page: number) => boards<Page<BoardUpload>>(`board-uploads?page=${page}`);
export const takeDownUpload = (id: string) => boardWrite('POST', `board-uploads/${encodeURIComponent(id)}/take-down`);
export const boardImageUrl = (id: string) => `${MAIN_SITE}/api/chat-images/${encodeURIComponent(id)}?show=1`;
export const coveredLabel = (video: boolean) => (video ? 'show nsfw video poster' : 'show nsfw picture');
export const boardThumbUrl = (id: string) => `${MAIN_SITE}/api/chat-images/${encodeURIComponent(id)}?thumb=320`;
