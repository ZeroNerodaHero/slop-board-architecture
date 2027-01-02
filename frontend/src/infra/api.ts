import { askBeside, NoAnswer, SILENCE_MS, type Stay } from '@/infra/ask-beside';
import type { AboutBlock, AboutPage } from '@/infra/about-blocks';
import { withCols } from '@/infra/about-shape';
import { slotsOf } from '@/infra/about-slots';
import type { AvatarInUse, AvatarPick } from '@/infra/avatar-pick';
import type { ChatLine } from '@/infra/atoms/chat-atoms';
import { type ChatAudio, peaksQuery } from '@/infra/chat-audio';
import type { ChatVideo } from '@/infra/chat-video';
import type { CallMark } from '@/infra/dm-call';
import type { Emote, GroupEmote, MineAnswer } from '@/infra/emotes';
import type { Slugged } from '@/infra/group-slug-map';
import { groupImage } from '@/infra/group-image';
import { learnSlugs } from '@/infra/group-slugs';
import type { Pressed } from '@/infra/in-turn';
import { answerText, CUT_SHORT, isLate, LATE_OK } from '@/infra/late-answer';
import type { LinkEmbed } from '@/infra/link-embed';
import type { Mascot } from '@/infra/mascot';
import { fromPage, pageAccount, writerChanged } from '@/infra/page-account';
import type { PictureSizes } from '@/infra/picture-size';
import type { NotificationKind, Presence, PresenceChoice } from '@/infra/frames';
import { learnCovered } from '@/infra/covered-pictures';
import { learnRemoved } from '@/infra/removed-pictures';
import { report } from '@/infra/report';
import { SAVE_PAGE } from '@/infra/save-page';
import { heardServerTime } from '@/infra/server-clock';
import type { DmNotice, SealedState } from '@/infra/shield/dm-logic';
import type { DmWire } from '@/infra/shield/envelope';
import type { SealedMedia } from '@/infra/shield/inner';
import type { Socials } from '@/infra/socials';
import { tellGroupsChanged } from '@/infra/tab-return';
import { readable } from '@/infra/unreached';
import { uploadLimit } from '@/infra/upload-limit';
import { noticeVpn, type UploadKind, withKind } from '@/infra/vpn';
import type { Reaction } from '@/shared-components/reaction-list';

export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(message: string, status: number, data: unknown = null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function channelChanged(data: unknown): boolean {
  return !!data && typeof data === 'object' && 'code' in data && data.code === 'channel_changed';
}

export function leftUnwritten(err: unknown): boolean {
  const data: unknown = err instanceof ApiError && err.data;
  return !!data && typeof data === 'object' && 'code' in data && data.code === 'save_left';
}

export function roleGone(err: unknown): boolean {
  const data: unknown = err instanceof ApiError && err.data;
  return !!data && typeof data === 'object' && 'code' in data && data.code === 'role_gone';
}

export function aboutTheChannel(err: unknown): boolean {
  const data: unknown = err instanceof ApiError && err.data;
  return (statusOf(err) === 404 && !roleGone(err)) || (!!data && typeof data === 'object' && 'code' in data && data.code === 'channel_changed');
}

export const LEFT_WORDS = 'changed somewhere else';

interface PartsLeft {
  left?: string[];
  name?: string;
}

export const leftWhole = (): ApiError => new ApiError(LEFT_WORDS, 409, { code: 'save_left' });

export const partsLeft = (left: string[], name: string): ApiError => new ApiError(LEFT_WORDS, 409, { code: 'save_left', left, name });

const partsOf = (err: unknown): PartsLeft => (leftUnwritten(err) && err instanceof ApiError ? (err.data as PartsLeft) : {});

export const leftOf = (err: unknown): string[] | undefined => partsOf(err).left;

export const nameBeside = (err: unknown): string | undefined => partsOf(err).name;

export class CutShort extends ApiError {
  constructor(message: string) {
    super(message, CUT_SHORT);
  }
}

export function againIfCut<T>(send: (again?: AbortSignal) => Promise<T>, gone?: AbortSignal): Promise<T> {
  return send().catch((err: unknown) => {
    if (!(err instanceof CutShort) || !gone || gone.aborted) throw err;
    return send(gone);
  });
}

interface OAuthVerified {
  oauth_verified?: boolean;
  has_page?: boolean;
}

export interface UserCard extends OAuthVerified {
  name: string;
  bio: string;
  verified: boolean;
  avatar: number | null;
  socials?: Socials;
  presence: Presence;
  followers?: number;
  following?: boolean;
  follows_you?: boolean;
  joined_at?: string | null;
  badge?: GroupBadge | null;
  rev?: number;
}

export interface DmLine {
  id: number;
  from: string;
  text: string;
  at: number;
  images: string[];
  sizes?: PictureSizes;
  video?: ChatVideo | null;
  audio?: ChatAudio;
  reply?: DmReply | null;
  mentions?: string[];
  reactions?: Reaction[];
  call?: CallMark | null;
  embed?: LinkEmbed | null;
  kind?: 'mascot';
  mascot?: string;
  sealed?: unknown;
  notice?: DmNotice | null;
  lock?: SealedState;
  skew?: boolean;
  sealedMedia?: SealedMedia;
  embedHidden?: boolean;
}

export type DmView = { viewing: false } | { viewing: true; seen: number };

export interface DmShield {
  on: boolean;
  by: string | null;
  at: number | null;
  pending?: DmShieldPending | null;
  optin?: boolean;
}

export interface DmShieldPending {
  by: string;
  at: number;
}

export interface DmKeys {
  me: string | null;
  them: ShieldKey | null;
}

export interface DmCallAnswer {
  id: string;
  server: string;
  channel: string;
  state: 'ringing' | 'accepted';
  peer: string;
  ring: number;
}

export interface DmReply {
  id: number;
  from?: string;
  text?: string;
  avatar?: number | null;
  images?: number;
  video?: boolean;
  audio?: boolean;
  gone?: boolean;
  waiting?: boolean;
}

export interface DmThread {
  id: string;
  name: string;
  verified: boolean;
  avatar: number | null;
  bio: string;
  presence: Presence;
  last: DmLine;
  unread: number;
  shield_on?: boolean;
  has_page?: boolean;
}

export interface Notification {
  id: number;
  kind: NotificationKind;
  name: string;
  actor: string;
  verified: boolean;
  avatar: number | null;
  at: number;
  read: boolean;
  text: string;
  session: number | null;
  channel?: string | null;
  badge?: GroupBadge | null;
  sealed?: boolean;
}

export function roomOf(n: { kind: NotificationKind; channel?: string | null }): { server: string; channel: string } | null {
  if ((n.kind !== 'chat' && n.kind !== 'mention') || !n.channel) return null;
  const slash = n.channel.indexOf('/');
  if (slash <= 0 || slash === n.channel.length - 1) return null;
  return { server: n.channel.slice(0, slash), channel: n.channel.slice(slash + 1) };
}

export interface NotifySettings {
  follow: boolean;
  dm: boolean;
  chat: boolean;
  mention: boolean;
}

export interface Followed extends OAuthVerified {
  name: string;
  verified: boolean;
  avatar: number | null;
  bio: string;
  presence: Presence;
  followed_at: string;
  mutual?: boolean;
}

export interface Person extends OAuthVerified {
  name: string;
  verified: boolean;
  avatar: number | null;
  bio: string;
  presence: Presence;
  following: boolean;
}

export interface SearchHit extends OAuthVerified {
  name: string;
  verified: boolean;
  avatar: number | null;
  bio: string;
  presence: Presence;
  following: boolean;
}

export const SEARCH_LIMIT = 20;

export interface Mention extends OAuthVerified {
  name: string;
  verified: boolean;
  avatar: number | null;
}
export const SEARCH_ANYWHERE_FROM = 3;

export function cleanSearch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
}

export function nameMatches(name: string, q: string): boolean {
  return q.length < SEARCH_ANYWHERE_FROM ? name.startsWith(q) : name.includes(q);
}

export interface GroupBadge {
  name: string;
  badge: string;
  color: string;
  icon?: number | null;
  about?: string | null;
  members?: number | null;
  banner?: number | null;
  title?: string | null;
  text_color?: string | null;
}

export interface Group extends GroupBadge {
  slug?: string;
  about: string;
  made_by: string | null;
  members: number;
  mine: boolean;
  public?: boolean;
  title?: string | null;
  tag?: number | null;
  primary?: boolean;
  favorite?: boolean;
}

export interface NewGroup {
  name: string;
  badge: string;
  color: string;
  text_color?: string | null;
  about: string;
  public?: boolean;
}

export interface Channel {
  name: string;
  about: string;
  home?: boolean;
  can_delete: boolean;
  can_edit?: boolean;
  made_by?: string | null;
  cooldown?: number;
  kind?: ChannelKind;
  user_limit?: number;
  uid?: string;
  hidden?: boolean;
  hidden_unread?: boolean;
  save_seq?: number;
  name_seq?: number;
  field_seqs?: Record<string, number>;
}

export type ChannelKind = 'text' | 'voice';

export const isVoice = (channel: { kind?: string }): boolean => channel.kind === 'voice';

export const homeChannel = (channels: Channel[] | undefined): string => (channels ?? []).find((c) => c.home)?.name ?? 'general';

export const canEditChannel = (channel: Channel): boolean => channel.can_edit ?? channel.can_delete;

export interface VoiceMember {
  name: string;
  uid: string;
  since: number;
  muted?: boolean;
  avatar?: number | null;
  has_page?: boolean;
}

export interface VoiceGrant {
  url: string;
  grant: string;
  ttl: number;
}

export const CHANNEL_CAP = 20;

export const VOICE_CHANNEL_CAP = 4;

export const TEXT_FULL = `${CHANNEL_CAP} text channels max. delete one first.`;

export const VOICE_FULL = `${VOICE_CHANNEL_CAP} voice channels max. delete one first.`;

export interface Server {
  name: string;
  slug?: string;
  badge: string;
  color: string;
  text_color?: string | null;
  about: string;
  members: number;
  mine: boolean;
  owner?: boolean;
  public?: boolean;
  title?: string | null;
  tag?: number | null;
  icon?: number | null;
  banner?: number | null;
  can_channels?: boolean;
  joined_at?: number | null;
  created_at?: number;
  favorite?: boolean;
  adult?: boolean;
  channels: Channel[];
  muted?: string[];
}

export interface RolePerms {
  appearance: boolean;
  roles: boolean;
  channels: boolean;
  kick: boolean;
  ban: boolean;
  emotes?: boolean;
  filter?: boolean;
}

export interface GroupRole {
  id: string;
  name: string;
  color: string;
  perms: RolePerms;
  channels?: string[];
  cooldown?: number;
}

export type SavedRole = Counted<GroupRole> & { left?: string[] };
export type SavedChannel = Channel & { left?: string[] };

export interface RoleBody {
  name: string;
  color: string;
  perms: RolePerms;
  channels: string[];
  cooldown: number;
}

export type RolePart = Partial<Omit<RoleBody, 'perms' | 'channels'>> & { perms?: Partial<RolePerms> };

export interface ChannelEdit {
  name?: string;
  about?: string;
  uid?: string;
}

export interface SeersChange {
  add: string[];
  remove: string[];
}

export interface ChannelSeers {
  roles: string[];
  hidden?: boolean;
}

export interface GroupRoom {
  name: string;
  slug?: string;
  badge: string;
  color: string;
  text_color?: string | null;
  about: string;
  members: number;
  mine: boolean;
  favorite?: boolean;
  owner: boolean;
  owner_role?: string;
  admin?: boolean;
  public?: boolean;
  adult?: boolean;
  adult_locked?: boolean;
  title?: string | null;
  tab_title?: string | null;
  renamed_at?: number | null;
  badge_changed_at?: number | null;
  tag?: number | null;
  member_order?: string;
  icon: number | null;
  banner: number | null;
  perms: RolePerms;
  roles: GroupRole[];
  channels?: Channel[];
  muted?: string[];
  pins?: Record<string, string[]>;
  voice?: Record<string, VoiceMember[]>;
  roster?: GroupMember[] | null;
  roster_next?: string | null;
  holders?: Record<string, string[]> | null;
  ban_count?: number | null;
  shield?: GroupShield | null;
  join?: { pending: boolean } | null;
  told?: Told | null;
  save_seq?: number;
  field_seqs?: Record<string, number>;
}

export type Counted<T> = T & { seq?: number };

export interface Told {
  id: string;
  to: string | null;
}

export interface GroupShield {
  id: string;
  epoch: number;
  rotate_since: number | string | null;
  keeper: boolean;
  keepers: string[];
  pending_count: number;
}

export type PinnedLine = ChatLine & { pinned_by: string | null; pinned_at: number };

export interface GroupMember {
  name: string;
  owner: boolean;
  avatar?: number | null;
  joined?: number;
  roles: { id: string; name: string; color: string }[];
  timeout?: number | null;
  possible_alt?: boolean;
  has_page?: boolean;
}

export type MemberLine = ChatLine & { channel: string };

export interface GroupBan {
  name: string;
  avatar: number | null;
  reason: string;
  banned_at: number;
  by: string | null;
  possible_alt?: boolean;
}

export interface GroupTimeout {
  name: string;
  avatar: number | null;
  until: number;
  reason: string;
  by: string | null;
  member: boolean;
  created_at: number;
}

export interface GroupBannedWord {
  word: string;
  normalized: string;
  created_at: number;
  match?: [number, number];
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
  total: number;
}

export interface WordsPage extends Page<GroupBannedWord> {
  q_normalized?: string;
  exact?: boolean;
}

export interface PageAsk {
  q?: string;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}

function pageQuery({ q, cursor, limit }: PageAsk): string {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (cursor) params.set('cursor', cursor);
  if (limit) params.set('limit', String(limit));
  const text = params.toString();
  return text ? `?${text}` : '';
}

export type AutomodMode = 'censor' | 'block';

export interface GroupAutomodSettings {
  enabled: boolean;
  mode: AutomodMode;
  warns_before_timeout: number;
  window_minutes: number;
  timeout_seconds: number;
  warns_before_ban: number;
}

function learnedAll<T extends Slugged>(list: T[]): T[] {
  learnSlugs(list);
  return list;
}

function learnedOne<T extends Slugged>(one: T): T {
  learnSlugs([one]);
  return one;
}

function learnedExplore(found: Explore): Explore {
  learnSlugs(found.yours);
  learnSlugs(found.discover);
  return found;
}

export function groupWords(group: { name: string; title?: string | null; tag?: number | null }): { title: string; tag: string | null } {
  const title = group.title && group.title.length > 0 ? group.title : group.name;
  const tag = group.tag == null ? null : String(group.tag).padStart(4, '0');
  return { title, tag };
}

export function groupMatches(group: { name: string; badge: string; about: string; title?: string | null; tag?: number | null }, query: string): boolean {
  if (!query) return true;
  const { title, tag } = groupWords(group);
  const named = tag ? `${title} #${tag} ${title}#${tag}` : title;
  return `${named} ${group.name} ${group.badge} ${group.about}`.toLowerCase().includes(query);
}

export { groupImage };

const BANNER_WIDTHS = [640, 1280, 1920] as const;
const BANNER_FULL_WIDTH = 2560;

export function groupBanner(name: string, version: number | null | undefined, cut: 'wide' | 'square'): { src: string; srcSet: string } | null {
  const full = groupImage(name, 'banner', version);
  if (!full) return null;
  if (cut === 'square') {
    return { src: `${full}&sq=320`, srcSet: `${full}&sq=320 1x, ${full}&sq=640 2x` };
  }
  const sized = BANNER_WIDTHS.map((w) => `${full}&w=${w} ${w}w`);
  return { src: `${full}&w=${BANNER_WIDTHS[1]}`, srcSet: [...sized, `${full} ${BANNER_FULL_WIDTH}w`].join(', ') };
}

export const mayDiscover = (group: Pick<Server, 'public' | 'adult'>): boolean => group.public !== false && group.adult !== true;

export type TrendingGroup = Pick<
  Server,
  'name' | 'slug' | 'title' | 'tag' | 'badge' | 'color' | 'text_color' | 'about' | 'icon' | 'banner' | 'public' | 'members' | 'mine'
> & {
  score: number;
};

export interface Trending {
  updated_at: number;
  groups: TrendingGroup[];
}

export interface Explore {
  yours: Server[];
  discover: Server[];
  groups_per_owner?: number;
  whose?: number;
}

export function mayMakeGroup(found: Explore): boolean {
  const owned = found.yours.filter((server) => server.owner === true).length;
  return owned < (found.groups_per_owner ?? 1);
}

export interface Grant {
  url: string;
  session: number;
  token: number;
}

export interface Janny {
  name: string;
  added_at: string;
}

export interface MeInfo {
  id: string | null;
  name: string | null;
  renamed_at: string | null;
  has_password?: boolean | null;
  oauth_verified?: boolean | null;
  held?: string[];
}

export type OAuthProvider = string;

export interface OAuthIdentities {
  has_password: boolean;
  oauth_verified?: boolean;
  identities: { provider: OAuthProvider; linked_at: string; name?: string | null; avatar?: string | null }[];
}

export interface Health {
  ok: boolean;
  env: string;
  version: string | null;
  deployed_at: string | null;
  build: string;
  up_secs: number;
  postgres: boolean;
  redis: boolean;
  debug_db: boolean;
  s3?: boolean;
  s3_bucket?: string;
  s3_endpoint?: string;
  errors_dropped: number;
  emotes?: number | null;
}

export interface ClientError {
  id: number;
  at: string;
  env: string;
  build: string | null;
  kind: string;
  page: string;
  phase: string | null;
  me: string | null;
  ip: string | null;
  ua: string | null;
  message: string;
  stack: string | null;
  extra: Record<string, unknown> | null;
}

export interface RequestOptions {
  report?: boolean;
  timeoutMs?: number;
  untilSilent?: boolean;
  beside?: Stay;
  cache?: RequestCache;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  keepalive?: boolean;
  tellsTime?: boolean;
  heard?: () => void;
  answered?: (res: Response) => void;
}

export interface GroupLines {
  pages: Record<string, ChatLine[]>;
  tag: string | null;
}

export interface DraftTurn {
  stamp: string;
  over?: string[];
}

export const quietly = (again: boolean): RequestOptions => (again ? { report: false, untilSilent: true } : {});
const askedAgain = (again: boolean): RequestOptions => (again ? { ...quietly(true), cache: 'no-store' } : {});
export const TOOK_TOO_LONG = 524;
export const TIMED_OUT = ['TimeoutError', 'AbortError'];

export interface LinesWait {
  signal: AbortSignal;
  heard: () => void;
}

export async function linesInTime<T>(ask: (wait: LinesWait) => Promise<T>, wanted: () => boolean = () => true, stay?: Stay): Promise<T> {
  const cut = new AbortController();
  const giveUp = () => cut.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  if (stay) stay.cut = giveUp;
  const silence = pressWait ?? SILENCE_MS;
  let limit = setTimeout(giveUp, silence);
  const heard = () => {
    clearTimeout(limit);
    if (wanted()) limit = setTimeout(giveUp, silence);
    else giveUp();
  };
  try {
    return await ask({ signal: cut.signal, heard });
  } catch (err) {
    throw err instanceof Error && TIMED_OUT.includes(err.name) ? new NoAnswer() : err;
  } finally {
    clearTimeout(limit);
  }
}

export async function textInPieces(res: Response, heard: () => void): Promise<string> {
  heard();
  const reader = res.body?.getReader();
  if (!reader) return res.text();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    heard();
    text += decoder.decode(value, { stream: true });
  }
}

const SAVE_WAIT_MS = 20_000;
const RENAME_WAIT_MS = 120_000;
const NEWEST_WAIT_MS = 10_000;

const orNoAnswer = <T>(sent: Promise<T>): Promise<T> =>
  sent.catch((err: unknown) => {
    throw err instanceof Error && TIMED_OUT.includes(err.name) ? new NoAnswer() : err;
  });

let pressWait: number | undefined;

export function inTime<T>(ask: () => Promise<T>, timeoutMs = SAVE_WAIT_MS): Promise<T> {
  pressWait = timeoutMs;
  try {
    return orNoAnswer(ask());
  } finally {
    pressWait = undefined;
  }
}

const savedInTime = <T>(method: string, path: string, body: unknown, timeoutMs = SAVE_WAIT_MS): Promise<T> => orNoAnswer(request<T>(method, path, body, { timeoutMs }));

function eitherOf(limit: AbortSignal, cut?: AbortSignal): AbortSignal {
  if (!cut) return limit;
  const both = new AbortController();
  for (const one of [cut, limit]) {
    if (one.aborted) both.abort(one.reason);
    else one.addEventListener('abort', () => both.abort(one.reason), { once: true });
  }
  return both.signal;
}

export interface SaveTurn {
  cut: AbortSignal;
  broke?: (err: unknown) => void;
  pressed: Pressed;
  parts?: Record<string, Pressed>;
  late: boolean;
  tells?: string;
  leaving?: unknown;
}

const orderOf = ({ pressed: { n, seen, after }, late }: Pick<SaveTurn, 'pressed' | 'late'>) => ({ n, ...(late && seen !== undefined && { seen, ...(after?.length && { after }) }) });

const inOrder = (turn?: Pick<SaveTurn, 'pressed' | 'late' | 'tells'>, parts?: Record<string, Pressed>) =>
  turn && {
    page: SAVE_PAGE,
    ...orderOf(parts ? turn : { ...turn, late: turn.late || turn.tells !== undefined }),
    ...(parts && { parts: Object.fromEntries(Object.entries(parts).map(([part, pressed]) => [part, orderOf({ pressed, late: turn.late || turn.tells === part })])) })
  };

const inItsTurn = (turn?: SaveTurn, timeoutMs = SAVE_WAIT_MS): RequestOptions => ({
  signal: eitherOf(AbortSignal.timeout(timeoutMs), turn?.cut),
  ...(turn?.leaving ? { keepalive: true, cache: 'no-store' } : {})
});

async function heardInTurn<T>(sent: Promise<T>, turn?: SaveTurn): Promise<T> {
  try {
    return await sent;
  } catch (err) {
    if (err instanceof TypeError) turn?.broke?.(err);
    throw err;
  }
}

const savedInTurn = <T>(method: string, path: string, body: object, turn?: SaveTurn): Promise<T> =>
  heardInTurn(orNoAnswer(request<T>(method, path, turn ? { ...body, turn: inOrder(turn, turn.parts) } : body, inItsTurn(turn))), turn);

export function keyed(key: string): RequestOptions {
  return { headers: { 'idempotency-key': key } };
}

const pressId = (method: string): Record<string, string> => (pressWait === undefined || method === 'GET' ? {} : { 'x-press': crypto.randomUUID() });

const GROUP_EDIT = /^\/api\/groups\b(?!.*\/read$)/;
const groupEditHeard = new Set<() => void>();

export function onGroupEdit(heard: () => void) {
  groupEditHeard.add(heard);
}

function tellingEdits<T>(method: string, path: string, answer: Promise<T>): Promise<T> {
  if (method === 'GET' || !GROUP_EDIT.test(path)) return answer;
  return answer.finally(() => groupEditHeard.forEach((heard) => heard()));
}

export async function request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  if (options.beside) return askBeside((wait) => request<T>(method, path, body, { ...options, ...wait, beside: undefined }), options.beside);
  if (options.untilSilent) return linesInTime((wait) => request<T>(method, path, body, { ...options, ...wait, untilSilent: false }));
  const raw = body instanceof Blob;
  const asked = Date.now();
  const timeoutMs = options.timeoutMs ?? pressWait;
  const res = fetch(path, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': raw ? body.type : 'application/json' }), ...pageAccount(method), ...pressId(method), ...options.headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    signal: options.signal ?? (timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs)),
    cache: options.cache,
    keepalive: options.keepalive
  });
  if (options.tellsTime) res.then(({ headers }) => heardServerTime(asked, headers.get('date'))).catch(() => undefined);
  return tellingEdits(method, path, answerOf<T>(method, path, res, options));
}

async function savePart<T>(path: string, part: object, whole: object, options?: RequestOptions): Promise<T> {
  try {
    return await request<T>('PATCH', path, part, options);
  } catch (err) {
    if (statusOf(err) !== 405) throw err;
    return request<T>('PUT', path, whole, options);
  }
}

type Progress = ((sent: number) => void) | undefined;

function uploadWithProgress<T>(
  method: 'PUT' | 'POST',
  path: string,
  body: Blob | FormData,
  onProgress: Progress,
  tooBig: string | null = null,
  failed = 'could not reach the server',
  { headers = {}, limited = false, gone }: { headers?: Record<string, string>; limited?: boolean; gone?: AbortSignal } = {}
): Promise<T> {
  if (gone?.aborted) return Promise.reject(new NoAnswer());
  const answer = new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let late = false;
    const giveUp = () => {
      limit?.end();
      reject(new NoAnswer());
      xhr.abort();
    };
    const limit = limited ? uploadLimit(giveUp) : null;
    gone?.addEventListener('abort', giveUp, { once: true });
    xhr.open(method, path);
    if (body instanceof Blob && body.type) xhr.setRequestHeader('content-type', body.type);
    for (const [name, value] of Object.entries({ ...pageAccount(method), ...headers })) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      limit?.moved(e.lengthComputable && e.loaded >= e.total);
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    xhr.onreadystatechange = () => {
      if (xhr.readyState === 2) late = isLate(xhr);
    };
    xhr.onprogress = () => limit?.moved(true);
    xhr.onload = () => {
      limit?.end();
      const { status, body: text, cut } = answerText(xhr, xhr.responseText);
      if (cut) {
        reject(new CutShort(failed));
        return;
      }
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (status >= 200 && status < 300) {
        if (data === null) reject(new ApiError(failed, CUT_SHORT));
        else resolve(data as T);
        return;
      }
      const said = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : '';
      if (status >= 500 && status !== 502 && status !== 504) {
        report('api', `${method} ${new URL(path, location.origin).pathname}: http ${status}${said ? ` ${said}` : ''}`);
      }
      if (limited && status === TOOK_TOO_LONG) {
        reject(new NoAnswer());
        return;
      }
      writerChanged(data);
      noticeVpn(data);
      reject(new ApiError(said || (status === 413 && tooBig ? tooBig : limited && status === CUT_SHORT ? failed : `http ${status}`), status, data));
    };
    xhr.onerror = () => {
      limit?.end();
      reject(late ? new CutShort(failed) : new ApiError(failed, 0));
    };
    xhr.send(body);
  });
  return tellingEdits(method, path, answer);
}

export function uploadInTime<T>(path: string, body: Blob, headers: Record<string, string>, onProgress?: Progress, gone?: AbortSignal): Promise<T> {
  return uploadWithProgress<T>('POST', path, body, onProgress, null, undefined, { headers, limited: true, gone });
}

const lostAs = (failed: string) => (err: unknown) => {
  throw err instanceof NoAnswer ? new ApiError(failed, 0) : err;
};

function uploadPicture<T>(method: 'PUT' | 'POST', path: string, body: Blob | FormData, onProgress: Progress): Promise<T> {
  return uploadWithProgress<T>(method, path, body, onProgress, null, undefined, { limited: true }).catch(lostAs('could not reach the server'));
}

function uploadToChat<T>(path: string, body: Blob, onProgress: Progress, tooBig: string | null = null, failed = 'could not reach the server', headers: Record<string, string> = {}, gone?: AbortSignal): Promise<T> {
  return uploadWithProgress<T>('POST', path, body, onProgress, tooBig, failed, { headers, limited: true, gone }).catch(lostAs(failed));
}

async function answerOf<T>(method: string, path: string, response: Promise<Response>, options: RequestOptions = {}): Promise<T> {
  const res = await response;
  options.heard?.();
  options.answered?.(res);
  const text = await (options.heard ? textInPieces(res, options.heard) : res.text());
  let data: unknown = null;
  let isPage = false;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    isPage = true;
  }
  const said = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : '';
  if (options.report !== false && res.status >= 500 && res.status !== 502 && res.status !== 504) {
    report('api', `${method} ${new URL(path, location.origin).pathname}: http ${res.status}${said ? ` ${said}` : ''}`);
  }
  if (!res.ok) {
    writerChanged(data);
    noticeVpn(data);
    throw new ApiError(said || `http ${res.status}`, res.status, data);
  }
  if (isPage) throw new ApiError(`http ${CUT_SHORT}`, CUT_SHORT);
  learnRemoved(text, data);
  learnCovered(data, text);
  return data as T;
}

export type ShieldFlags = {
  keys: boolean;
  dms: boolean;
  media: boolean;
  groups: boolean;
  unfurl: boolean;
  passkeys?: boolean;
  link?: boolean;
  optin?: boolean;
};
export type ShieldConfig = {
  enabled: ShieldFlags;
  allowed: boolean;
  rp_id?: string;
  moderation_keys: { mkid: string; ed25519: string }[];
  limits: Record<string, number>;
};
export type ShieldPasskey = {
  cred_hash: string;
  cred_id: string;
  prf_salt: string;
  kid: string;
  iv: string;
  ct: string;
  label: string;
  aaguid: string | null;
  transports: string[];
  created_at: number;
  last_used_at: number | null;
};
export type ShieldPasskeyBody = { cred_id: string; prf_salt: string; kid: string; iv: string; ct: string; label: string; aaguid?: string; transports?: string[] };
export type ShieldLinkState = 'new' | 'open' | 'joined' | 'revealed' | 'sealed' | 'done' | 'gone';
export type ShieldLinkPeer = { device?: string | null; place?: string | null; at?: number | null; abroad?: boolean };
export type ShieldLinkMade = { link_id: string; handle: string; expires_ms: number };
export type ShieldLinkJoined = { link_id: string; giver: ShieldLinkPeer };
export type ShieldLinkJoin = { link_id?: string; handle?: string; via: 1 | 2; epk: string };
export type ShieldLinkView = {
  state: ShieldLinkState;
  reason?: string;
  via?: number;
  epk_c?: string;
  commit?: string;
  epk_j?: string;
  peer?: ShieldLinkPeer;
  iv?: string;
  ct?: string;
  expires_ms?: number;
};
export type ShieldKey = {
  user_id: string;
  name: string;
  kid: string;
  x25519: string;
  ed25519: string;
  binding_sig: string;
  created_ms: number;
  retired_at?: string | null;
};
export type ShieldMe = { key: ShieldKey | null; history: string[]; logins: number };
export type ShieldKeyBody = { kid: string; x25519: string; ed25519: string; binding_sig: string; created_ms: number };

const dmPage = (path: string, again = false) =>
  linesInTime((wait) => request<{ name: string; friends: boolean; lines: DmLine[]; shield?: DmShield; keys?: DmKeys }>('GET', path, undefined, { ...wait, ...(again ? { report: false, cache: 'no-store' } : {}) }));

export const api = {
  me: (timeoutMs?: number) => request<MeInfo>('GET', '/api/me', undefined, { timeoutMs }),
  meAgain: (signal: AbortSignal) => request<MeInfo>('GET', '/api/me', undefined, { signal, report: false }),
  shieldConfig: (options?: RequestOptions) => request<ShieldConfig>('GET', '/api/shield/config', undefined, { ...options, report: false }),
  shieldMe: (options?: RequestOptions) => request<ShieldMe>('GET', '/api/shield/me', undefined, { ...options, report: false }),
  putShieldKeys: (body: ShieldKeyBody) => request<{ key: ShieldKey }>('PUT', '/api/shield/keys', body, { report: false }),
  shieldKeysOf: (name: string, timeoutMs?: number) => request<ShieldKey>('GET', `/api/shield/keys/${encodeURIComponent(name)}`, undefined, { timeoutMs, report: false }),
  shieldKeyHistory: (kid: string) => request<ShieldKey>('GET', `/api/shield/keys/history/${encodeURIComponent(kid)}`, undefined, { report: false }),
  shieldPasskeys: () => request<{ passkeys: ShieldPasskey[] }>('GET', '/api/shield/passkeys', undefined, { report: false }),
  addShieldPasskey: (body: ShieldPasskeyBody) => request<{ passkey: ShieldPasskey }>('POST', '/api/shield/passkeys', body, { report: false }),
  renameShieldPasskey: (cred: string, label: string) =>
    request<{ passkey: ShieldPasskey }>('PATCH', `/api/shield/passkeys/${encodeURIComponent(cred)}`, { label }, { report: false }),
  usedShieldPasskey: (cred: string) => request<null>('POST', `/api/shield/passkeys/${encodeURIComponent(cred)}/used`, undefined, { report: false }),
  removeShieldPasskey: (cred: string) => request<null>('DELETE', `/api/shield/passkeys/${encodeURIComponent(cred)}`, undefined, { report: false }),
  makeShieldLink: () => request<ShieldLinkMade>('POST', '/api/shield/links', {}, { report: false }),
  commitShieldLink: (id: string, commit: string) => request<null>('POST', `/api/shield/links/${encodeURIComponent(id)}/commit`, { commit }, { report: false }),
  joinShieldLink: (body: ShieldLinkJoin) => request<ShieldLinkJoined>('POST', '/api/shield/links/join', body, { report: false }),
  revealShieldLink: (id: string, epk: string) => request<null>('POST', `/api/shield/links/${encodeURIComponent(id)}/reveal`, { epk }, { report: false }),
  sealShieldLink: (id: string, iv: string, ct: string, timeoutMs?: number) => request<null>('POST', `/api/shield/links/${encodeURIComponent(id)}/seal`, { iv, ct }, { report: false, timeoutMs }),
  shieldLink: (id: string) => request<ShieldLinkView>('GET', `/api/shield/links/${encodeURIComponent(id)}`, undefined, { report: false, cache: 'no-store' }),
  doneShieldLink: (id: string) => request<null>('POST', `/api/shield/links/${encodeURIComponent(id)}/done`, undefined, { report: false }),
  stopShieldLink: (id: string, reason: 'mismatch' | 'cancel') => request<null>('DELETE', `/api/shield/links/${encodeURIComponent(id)}`, { reason }, { report: false }),
  meAsked: (response: Promise<Response>) => answerOf<MeInfo>('GET', '/api/me', response),
  signup: (name: string, password: string, turnstile_token?: string) => request<{ name: string }>('POST', '/api/signup', { name, password, turnstile_token }),
  login: (name: string, password: string, turnstile_token?: string) => request<{ name: string }>('POST', '/api/login', { name, password, turnstile_token }),
  turnstileConfig: (options?: RequestOptions) => request<{ enabled: boolean; siteKey: string | null }>('GET', '/api/config/turnstile', undefined, options),
  logout: (timeoutMs?: number) => request<null>('POST', '/api/logout', undefined, { timeoutMs, keepalive: true }),
  logoutAll: (timeoutMs?: number) => request<null>('POST', '/api/logout-all', undefined, { timeoutMs, keepalive: true }),
  changePassword: (old: string, next: string, timeoutMs?: number) => request<null>('POST', '/api/password', { old, new: next }, { timeoutMs }),
  oauthProviders: () => request<{ providers: OAuthProvider[] }>('GET', '/api/oauth/providers'),
  oauthIdentities: () => request<OAuthIdentities>('GET', '/api/oauth/identities'),
  oauthUnlink: (provider: OAuthProvider) => request<null>('POST', `/api/oauth/${provider}/unlink`),
  nameFree: (name: string) => request<{ free: boolean }>('GET', `/api/names/${encodeURIComponent(name)}`),
  oauthSignupInfo: () => request<{ provider: OAuthProvider; suggested: string }>('GET', '/api/oauth/signup'),
  oauthSignup: (name: string, turnstile_token?: string) => request<{ id: string; name: string }>('POST', '/api/oauth/signup', { name, turnstile_token }),
  oauthHandoff: (code: string, state: string) => request<{ next: 'done' | 'pick'; provider?: OAuthProvider }>('POST', '/api/oauth/handoff', { code, state }),
  rename: (name: string, password: string) => savedInTime<{ id: string; name: string; renamed_at: string }>('POST', '/api/name', { name, password }, RENAME_WAIT_MS),
  groups: (again = false) => request<Group[]>('GET', '/api/groups', undefined, askedAgain(again)).then(learnedAll),
  createGroup: (group: NewGroup, key: string) => request<Group>('POST', '/api/groups', group, keyed(key)).finally(tellGroupsChanged),
  joinGroup: (name: string) => request<{ pending?: boolean } | null>('POST', `/api/groups/${encodeURIComponent(name)}/join`).finally(tellGroupsChanged),
  askPastIpBan: (name: string) => request<{ pending?: boolean } | null>('POST', `/api/groups/${encodeURIComponent(name)}/ip-appeal`).finally(tellGroupsChanged),
  leaveGroup: (name: string) => request<null>('POST', `/api/groups/${encodeURIComponent(name)}/leave`).finally(tellGroupsChanged),
  setPrimaryGroup: (name: string) => request<null>('PUT', `/api/groups/${encodeURIComponent(name)}/primary`),
  clearPrimaryGroup: (name: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(name)}/primary`),
  favoriteGroup: (name: string) => request<null>('POST', `/api/groups/${encodeURIComponent(name)}/favorite`),
  unfavoriteGroup: (name: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(name)}/favorite`),
  deleteGroup: (name: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(name)}`).finally(tellGroupsChanged),
  group: (name: string, roster?: number, again = false, seen?: string) =>
    request<GroupRoom>('GET', `/api/groups/${encodeURIComponent(name)}${roster === undefined ? '' : `?roster=${roster}${seen ? `&seen=${seen}` : ''}`}`, undefined, {
      tellsTime: true,
      ...askedAgain(again)
    }).then(learnedOne),
  groupInTime: (name: string) => request<GroupRoom>('GET', `/api/groups/${encodeURIComponent(name)}?roster=1`, undefined, { timeoutMs: SAVE_WAIT_MS }),
  groupMessages: async (name: string, limit?: number, again = false, wanted?: () => boolean, seen?: GroupLines): Promise<GroupLines> => {
    let same = false;
    let tag: string | null = null;
    const query = seen?.tag ? `?seen=${encodeURIComponent(seen.tag)}` : limit === undefined ? '' : `?limit=${limit}`;
    const answered = (res: Response) => {
      same = res.status === 204;
      tag = res.headers.get('x-lines-tag');
    };
    const pages = await linesInTime(
      (wait) => request<Record<string, ChatLine[]>>('GET', `/api/groups/${encodeURIComponent(name)}/messages${query}`, undefined, { ...wait, report: !again, cache: again ? 'no-store' : undefined, answered }),
      wanted
    );
    return seen && same ? seen : { pages, tag };
  },
  explore: (again = false, beside?: Stay) => request<Explore>('GET', '/api/explore', undefined, again ? askedAgain(again) : { beside }).then(learnedExplore),
  trendingGroups: (options?: RequestOptions) => request<Trending>('GET', '/api/groups/trending', undefined, options),
  createChannel: (server: string, name: string, about = '', kind: ChannelKind = 'text') =>
    request<Channel>('POST', `/api/groups/${encodeURIComponent(server)}/channels`, { name, about, kind }),
  joinVoice: (server: string, channel: string, tab: string, rejoin = false) =>
    request<VoiceGrant>('POST', `/api/groups/${encodeURIComponent(server)}/voice/${encodeURIComponent(channel)}/join`, { tab, rejoin }, { report: false }),
  setChannelOrder: (server: string, order: string[]) => request<{ order: string[] }>('PUT', `/api/groups/${encodeURIComponent(server)}/channels`, { order }),
  editChannel: (server: string, channel: string, edit: ChannelEdit, givesUp = false, turn?: SaveTurn) => {
    const path = `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}`;
    return givesUp ? savedInTurn<SavedChannel>('PUT', path, edit, turn && { ...turn, ...(edit.name !== undefined && { tells: 'name' }) }) : request<SavedChannel>('PUT', path, edit);
  },
  deleteChannel: (server: string, channel: string, uid?: string) =>
    request<null>('DELETE', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}${uid ? `?uid=${encodeURIComponent(uid)}` : ''}`),
  setChannelCooldown: (server: string, channel: string, seconds: number, uid?: string, turn?: SaveTurn) =>
    savedInTurn<Counted<{ cooldown: number }>>('PUT', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/cooldown`, { seconds, uid }, turn),
  setChannelRoles: (server: string, channel: string, roles: string[], uid?: string, change?: SeersChange, turn?: SaveTurn) =>
    savedInTurn<Counted<ChannelSeers>>('PUT', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/roles`, { roles, uid, ...change }, turn),
  muteChannel: (server: string, channel: string) => request<null>('PUT', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/mute`),
  channelPins: (server: string, channel: string) =>
    request<{ pins: PinnedLine[] }>('GET', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/pins`),
  pinLine: (server: string, channel: string, id: string) =>
    request<PinnedLine>('POST', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/pins/${encodeURIComponent(id)}`),
  unpinLine: (server: string, channel: string, id: string) =>
    request<null>('DELETE', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/pins/${encodeURIComponent(id)}`),
  unmuteChannel: (server: string, channel: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/mute`),
  readChannel: (server: string, channel: string, id: number, uid?: string) =>
    request<null>('PUT', `/api/groups/${encodeURIComponent(server)}/channels/${encodeURIComponent(channel)}/read`, { id, uid }, { keepalive: true, untilSilent: true }),
  saveGroupName: (name: string, title: string, turn?: SaveTurn) =>
    savedInTurn<Counted<{ title: string; renamed_at: number | null; slug: string }>>('PUT', `/api/groups/${encodeURIComponent(name)}/name`, { name: title }, turn),
  setGroupBadge: (name: string, badge: string, turn?: SaveTurn) =>
    savedInTurn<Counted<{ badge: string; badge_changed_at: number | null }>>('PUT', `/api/groups/${encodeURIComponent(name)}/badge`, { badge }, turn),
  saveGroupAbout: (name: string, about: string, turn?: SaveTurn) => savedInTurn<Counted<{ about: string }>>('PUT', `/api/groups/${encodeURIComponent(name)}/about`, { about }, turn),
  saveGroupTabTitle: (name: string, tabTitle: string, turn?: SaveTurn) =>
    savedInTurn<Counted<{ tab_title: string | null }>>('PUT', `/api/groups/${encodeURIComponent(name)}/tab-title`, { tab_title: tabTitle }, turn),
  saveGroupColor: (name: string, color: string, textColor: string | null, turn?: SaveTurn) =>
    savedInTurn<Counted<{ color: string; text_color: string | null }>>('PUT', `/api/groups/${encodeURIComponent(name)}/color`, { color, text_color: textColor ?? 'auto' }, turn),
  setGroupPublic: (name: string, isPublic: boolean) => request<{ public: boolean }>('PUT', `/api/groups/${encodeURIComponent(name)}/access`, { public: isPublic }),
  setGroupAdult: (name: string, adult: boolean) => request<{ adult: boolean; locked: boolean }>('PUT', `/api/groups/${encodeURIComponent(name)}/adult`, { adult }),
  liftGroupAdultLock: (name: string) => request<{ adult: boolean; locked: boolean }>('DELETE', `/api/groups/${encodeURIComponent(name)}/adult/lock`),
  setMemberOrder: (name: string, order: 'name' | 'newest' | 'oldest') => request<{ order: string }>('PUT', `/api/groups/${encodeURIComponent(name)}/order`, { order }),
  saveGroupIcon: (name: string, jpeg: Blob, onProgress?: Progress) =>
    uploadPicture<{ icon: number }>('PUT', `/api/groups/${encodeURIComponent(name)}/icon`, jpeg, onProgress),
  saveGroupBanner: (name: string, jpeg: Blob, onProgress?: Progress) =>
    uploadPicture<{ banner: number }>('PUT', `/api/groups/${encodeURIComponent(name)}/banner`, jpeg, onProgress),
  groupEmotes: (group: string) => request<{ emotes: GroupEmote[]; max: number; manage: boolean }>('GET', `/api/groups/${encodeURIComponent(group)}/emotes`),
  uploadEmote: (group: string, picture: Blob, name: string, onProgress?: Progress) => {
    const form = new FormData();
    form.set('name', name);
    form.set('image', picture, 'emote');
    return uploadPicture<GroupEmote>('POST', `/api/groups/${encodeURIComponent(group)}/emotes`, form, onProgress);
  },
  renameEmote: (group: string, id: string, name: string) =>
    request<GroupEmote>('PATCH', `/api/groups/${encodeURIComponent(group)}/emotes/${encodeURIComponent(id)}`, { name }),
  deleteEmote: (group: string, id: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/emotes/${encodeURIComponent(id)}`),
  myEmotes: (group?: string | null, again = false) => request<MineAnswer>('GET', group ? `/api/emotes/mine?group=${encodeURIComponent(group)}` : '/api/emotes/mine', undefined, quietly(again)),
  emotes: (ids: readonly string[], again = false) => request<{ emotes: Emote[] }>('GET', `/api/emotes?ids=${ids.map(encodeURIComponent).join(',')}`, undefined, quietly(again)),
  groupMembers: (name: string) => request<GroupMember[]>('GET', `/api/groups/${encodeURIComponent(name)}/members`),
  groupMembersPage: (name: string, page: { limit: number; after?: string | null; q?: string }) => {
    const query = new URLSearchParams({ limit: String(page.limit) });
    if (page.after) query.set('after', page.after);
    if (page.q) query.set('q', page.q);
    return request<{ members: GroupMember[]; next: string | null }>('GET', `/api/groups/${encodeURIComponent(name)}/members?${query}`);
  },
  groupBans: (name: string, ask: PageAsk = {}) =>
    request<Page<GroupBan>>('GET', `/api/groups/${encodeURIComponent(name)}/bans${pageQuery(ask)}`, undefined, { signal: ask.signal }),
  createRole: (group: string, role: RoleBody) => request<GroupRole>('POST', `/api/groups/${encodeURIComponent(group)}/roles`, role),
  saveRole: (group: string, id: string, part: RolePart, whole: RoleBody, turn?: SaveTurn, parts?: Record<string, Pressed>) =>
    heardInTurn(orNoAnswer(savePart<SavedRole>(`/api/groups/${encodeURIComponent(group)}/roles/${id}`, { ...part, turn: inOrder(turn, parts) }, { ...whole, turn: inOrder(turn, parts) }, inItsTurn(turn))), turn),
  deleteRole: (group: string, id: string, pressed: Pressed) => request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/roles/${id}`, { turn: inOrder({ pressed, late: false }) }),
  giveRole: (group: string, id: string, name: string) => request<null>('POST', `/api/groups/${encodeURIComponent(group)}/roles/${id}/members`, { name }),
  takeRole: (group: string, id: string, name: string) =>
    request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/roles/${id}/members/${encodeURIComponent(name)}`),
  timeoutMember: (group: string, name: string, seconds: number, reason = '') =>
    request<null>('POST', `/api/groups/${encodeURIComponent(group)}/timeout`, { name, seconds, reason }),
  liftTimeout: (group: string, name: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/timeout/${encodeURIComponent(name)}`),
  groupTimeouts: (group: string, ask: PageAsk = {}) =>
    request<Page<GroupTimeout>>('GET', `/api/groups/${encodeURIComponent(group)}/timeouts${pageQuery(ask)}`, undefined, { tellsTime: true, signal: ask.signal }),
  transferOwnership: (group: string, name: string) => request<null>('POST', `/api/groups/${encodeURIComponent(group)}/transfer`, { name }),
  renameOwnerRole: (group: string, name: string, turn?: SaveTurn) => savedInTurn<Counted<{ name: string }>>('PUT', `/api/groups/${encodeURIComponent(group)}/owner-role`, { name }, turn),
  revokeOwner: (group: string, name: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/owners/${encodeURIComponent(name)}`),
  kickMember: (group: string, name: string) => request<null>('POST', `/api/groups/${encodeURIComponent(group)}/kick`, { name }),
  groupMember: (group: string, name: string) => request<GroupMember>('GET', `/api/groups/${encodeURIComponent(group)}/members/${encodeURIComponent(name)}`),
  groupMemberMessages: (group: string, name: string, before?: string | null) => {
    const query = before ? `?before=${encodeURIComponent(before)}` : '';
    return request<{ lines: MemberLine[]; next: string | null }>('GET', `/api/groups/${encodeURIComponent(group)}/members/${encodeURIComponent(name)}/messages${query}`);
  },
  deleteGroupMessage: (group: string, channel: string, id: string) =>
    request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/channels/${encodeURIComponent(channel)}/messages/${encodeURIComponent(id)}`),
  voiceMute: (group: string, name: string, muted: boolean) =>
    request<{ muted: boolean }>('POST', `/api/groups/${encodeURIComponent(group)}/voice-mute`, { name, muted }),
  voiceDisconnect: (group: string, name: string) => request<null>('POST', `/api/groups/${encodeURIComponent(group)}/voice-disconnect`, { name }),
  banMember: (group: string, name: string, reason: string, turn?: SaveTurn) =>
    (turn ? savedInTurn : request)<null>('POST', `/api/groups/${encodeURIComponent(group)}/ban`, { name, reason }, turn),
  unbanMember: (group: string, name: string) => request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/bans/${encodeURIComponent(name)}`),
  groupAutomod: (group: string) => request<GroupAutomodSettings>('GET', `/api/groups/${encodeURIComponent(group)}/automod`),
  saveGroupAutomod: (group: string, part: Partial<GroupAutomodSettings>, whole: GroupAutomodSettings, turn: SaveTurn, parts: Record<string, Pressed>, timeoutMs?: number) =>
    heardInTurn(savePart<GroupAutomodSettings>(`/api/groups/${encodeURIComponent(group)}/automod`, { ...part, turn: inOrder(turn, parts) }, { ...whole, turn: inOrder(turn, parts) }, inItsTurn(turn, timeoutMs)), turn),
  bannedWords: (group: string, ask: PageAsk = {}) =>
    request<WordsPage>('GET', `/api/groups/${encodeURIComponent(group)}/automod/words${pageQuery(ask)}`, undefined, { signal: ask.signal }),
  addBannedWord: (group: string, word: string, turn?: SaveTurn) => savedInTurn<GroupBannedWord>('POST', `/api/groups/${encodeURIComponent(group)}/automod/words`, { word }, turn),
  removeBannedWord: (group: string, normalized: string) =>
    request<null>('DELETE', `/api/groups/${encodeURIComponent(group)}/automod/words/${encodeURIComponent(normalized)}`),
  hideGroupEmbed: (group: string, channel: string, id: string) =>
    request<null>('POST', `/api/groups/${encodeURIComponent(group)}/channels/${encodeURIComponent(channel)}/messages/${encodeURIComponent(id)}/embed/hide`),
  siteJannies: () => request<Janny[]>('GET', '/api/jannies'),
  addSiteJanny: (who: string) => request<null>('POST', '/api/jannies', { name: who }),
  removeSiteJanny: (who: string) => request<null>('DELETE', `/api/jannies/${encodeURIComponent(who)}`),
  user: (name: string, options?: RequestOptions) => request<UserCard>('GET', `/api/users/${name}`, undefined, options),
  newestUser: (name: string) => savedInTime<UserCard>('GET', `/api/users/${name}`, undefined, NEWEST_WAIT_MS),
  following: (options?: RequestOptions) => request<Followed[]>('GET', '/api/following', undefined, options),
  follow: (name: string) => request<null>('POST', `/api/users/${encodeURIComponent(name)}/follow`, undefined, fromPage),
  unfollow: (name: string) => request<null>('POST', `/api/users/${encodeURIComponent(name)}/unfollow`, undefined, fromPage),
  search: (q: string, options?: RequestOptions) => request<SearchHit[]>('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, options),
  mentions: (ctx: string, q: string, limit: number, signal?: AbortSignal) =>
    request<Mention[]>('GET', `/api/mentions?ctx=${encodeURIComponent(ctx)}&q=${encodeURIComponent(q)}&limit=${limit}`, undefined, { signal }),
  uploadChatImage: (picture: Blob, kind: UploadKind, onProgress?: Progress, stop?: AbortSignal) =>
    uploadToChat<{ id: string; width?: number | null; height?: number | null }>(withKind('/api/chat-images', kind), picture, onProgress, null, undefined, {}, stop),
  uploadChatVideo: (video: Blob, kind: UploadKind, onProgress?: Progress, gone?: AbortSignal, stop?: AbortSignal) =>
    againIfCut(
      (again) =>
        uploadToChat<{ id: string; poster: string; duration_ms?: number; width?: number | null; height?: number | null; bytes?: number }>(
          withKind('/api/chat-videos', kind),
          video,
          again ? undefined : onProgress,
          'video too big. 10 mb at most',
          'could not send the video',
          LATE_OK,
          again ?? stop
        ),
      gone
    ),
  uploadChatAudio: (audio: Blob, peaks: readonly number[] | undefined, kind: UploadKind, onProgress?: Progress, stop?: AbortSignal) =>
    uploadToChat<{ id: string; duration_ms: number; peaks?: number[] | null }>(
      withKind(`/api/chat-audio${peaksQuery(peaks)}`, kind),
      audio,
      onProgress,
      'voice message too big. 2 mb at most',
      'could not send the voice message',
      {},
      stop
    ),
  people: () => request<Person[]>('GET', '/api/people'),
  dms: (again = false) => linesInTime((wait) => request<DmThread[]>('GET', '/api/dms', undefined, { ...wait, report: !again })),
  dmThread: (name: string, before?: number, again = false) => dmPage(`/api/dm/${encodeURIComponent(name)}${before === undefined ? '' : `?before=${before}`}`, again),
  dmThreadAfter: (name: string, id: number) => dmPage(`/api/dm/${encodeURIComponent(name)}/after?id=${id}`),
  sendSealedDm: (name: string, sealed: DmWire, blobs: string[], key: string, as: string, view: DmView) =>
    request<DmLine & { to: string }>('POST', `/api/dm/${encodeURIComponent(name)}`, { kind: 'sealed', sealed, blobs, as, ...view }, { report: false, ...keyed(key) }),
  setDmShield: (name: string, on: boolean, sealed: DmWire, view: DmView) =>
    request<DmShield & { id: number }>('PUT', `/api/dm/${encodeURIComponent(name)}/shield`, { on, sealed, ...view }, { report: false }),
  offDmShield: (name: string, sealed: DmWire) =>
    request<DmShield & { id: number | null }>('POST', `/api/dm/${encodeURIComponent(name)}/shield/off`, { sealed }, { report: false }),
  askDmShield: (name: string) =>
    request<{ pending: DmShieldPending | null }>('POST', `/api/dm/${encodeURIComponent(name)}/shield/request`, undefined, { report: false }),
  cancelDmShield: (name: string) => request<{ pending: null }>('POST', `/api/dm/${encodeURIComponent(name)}/shield/cancel`, undefined, { report: false }),
  declineDmShield: (name: string) => request<{ pending: null }>('POST', `/api/dm/${encodeURIComponent(name)}/shield/decline`, undefined, { report: false }),
  nudgeDmShield: (name: string, as: string, view: DmView) => request<(DmLine & { to: string }) | null>('POST', `/api/dm/${encodeURIComponent(name)}/shield/nudge`, { as, ...view }, { report: false }),
  sendDm: (name: string, text: string, images: string[], reply: number | null, video: string | null, audio: string | null, unsealed: boolean, key: string, as: string, view: DmView) =>
    request<DmLine & { to: string }>('POST', `/api/dm/${encodeURIComponent(name)}`, {
      ...(unsealed ? { kind: 'plain' } : {}),
      text,
      images,
      ...(reply === null ? {} : { reply }),
      ...(video === null ? {} : { video }),
      ...(audio === null ? {} : { audio }),
      as,
      ...view
    }, keyed(key)),
  mascotDm: (name: string, mascot: Mascot, key: string, as: string, view: DmView) => request<DmLine & { to: string }>('POST', `/api/dm/${encodeURIComponent(name)}`, { kind: 'mascot', mascot, as, ...view }, keyed(key)),
  reactDm: (name: string, id: number, emoji: string, on: boolean, as: string) =>
    request<{ id: number; reactions: unknown }>('PUT', `/api/dm/${encodeURIComponent(name)}/react`, { id, emoji, on, as }),
  readDm: (name: string, id: number) => request<null>('PUT', `/api/dm/${encodeURIComponent(name)}/read`, { id }, { keepalive: true, untilSilent: true }),
  hideDmEmbed: (name: string, id: number) => request<null>('POST', `/api/dm/${encodeURIComponent(name)}/embed/hide`, { id }),
  deleteDm: (name: string, id: number) => request<null>('POST', `/api/dm/${encodeURIComponent(name)}/delete`, { id }),
  deleteDmPlaintext: (name: string) => request<{ deleted: number }>('POST', `/api/dm/${encodeURIComponent(name)}/delete-plaintext`),
  startDmCall: (name: string, id: string, tab: string) =>
    request<DmCallAnswer>('POST', `/api/dm/${encodeURIComponent(name)}/call`, { id, tab }, { report: false }),
  acceptDmCall: (name: string, id: string, tab: string) =>
    request<DmCallAnswer>('POST', `/api/dm/${encodeURIComponent(name)}/call/accept`, { id, tab }, { report: false }),
  declineDmCall: (name: string, id: string) => request<null>('POST', `/api/dm/${encodeURIComponent(name)}/call/decline`, { id }, { report: false }),
  endDmCall: (name: string, id: string) => request<null>('POST', `/api/dm/${encodeURIComponent(name)}/call/end`, { id }, { report: false }),
  searchDm: (name: string, q: string) =>
    linesInTime((wait) => request<{ lines: DmLine[] }>('GET', `/api/dm/${encodeURIComponent(name)}/search?q=${encodeURIComponent(q)}`, undefined, wait)),
  notifications: (timeoutMs?: number, again = false) =>
    request<{ settings: NotifySettings; items: Notification[]; asks_wait?: boolean }>('GET', '/api/notifications', undefined, { timeoutMs, untilSilent: timeoutMs === undefined, report: !again }),
  readNotifications: (id: number) => request<null>('PUT', '/api/notifications/read', { id }),
  dismissNotification: (id: number) => request<null>('DELETE', `/api/notifications/${id}`),
  saveNotifySettings: (settings: NotifySettings, timeoutMs?: number) => request<NotifySettings>('PUT', '/api/notifications/settings', settings, { timeoutMs }),
  saveBio: (name: string, bio: string, timeoutMs?: number) => request<{ name: string; bio: string; rev?: number }>('PUT', `/api/users/${name}`, { bio }, { timeoutMs }),
  aboutBlocks: (name: string, options?: RequestOptions) =>
    request<AboutPage>('GET', `/api/users/${encodeURIComponent(name)}/about-blocks`, undefined, options).then(withCols),
  aboutDraft: (name: string, timeoutMs?: number) => request<AboutPage>('GET', `/api/users/${encodeURIComponent(name)}/about-blocks/draft`, undefined, { timeoutMs }).then(withCols),
  saveAboutDraft: (name: string, blocks: AboutBlock[], cols: number, pcols: number | undefined, turn: DraftTurn, options: RequestOptions = {}) =>
    request<AboutPage>('PUT', `/api/users/${encodeURIComponent(name)}/about-blocks`, { blocks, cols, ...(pcols === undefined ? {} : { pcols }), ...turn }, options).then(withCols),
  publishAbout: (name: string, blocks: AboutBlock[], cols: number, pcols: number | undefined, turn: DraftTurn, timeoutMs?: number) =>
    request<AboutPage>('POST', `/api/users/${encodeURIComponent(name)}/about-blocks/publish`, { blocks, cols, ...(pcols === undefined ? {} : { pcols }), ...turn }, { timeoutMs }).then(withCols),
  aboutPresets: (name: string) => request<unknown>('GET', `/api/users/${encodeURIComponent(name)}/about-blocks/presets`).then(slotsOf),
  saveAboutPreset: (name: string, slot: number, blocks: AboutBlock[], cols: number, pcols?: number) =>
    request<unknown>('PUT', `/api/users/${encodeURIComponent(name)}/about-blocks/presets/${slot}`, { blocks, cols, ...(pcols === undefined ? {} : { pcols }) }).then(
      slotsOf
    ),
  clearAboutPreset: (name: string, slot: number) => request<unknown>('DELETE', `/api/users/${encodeURIComponent(name)}/about-blocks/presets/${slot}`).then(slotsOf),
  saveAboutFile: (name: string, type: 'image' | 'video', file: Blob, onProgress?: Progress) =>
    uploadWithProgress<{ id: number; type: string; src: string }>('PUT', `/api/users/${encodeURIComponent(name)}/about-file?type=${type}`, file, onProgress),
  saveAvatar: (name: string, jpeg: Blob, onProgress?: Progress) =>
    uploadPicture<{ name: string; avatar: number; rev?: number }>('PUT', `/api/users/${name}/avatar`, jpeg, onProgress),
  avatarInUse: (name: string, again = false) => request<AvatarInUse>('GET', `/api/users/${name}/avatar/use`, undefined, quietly(again)),
  useAvatar: (name: string, pick: AvatarPick) => savedInTime<AvatarInUse>('PUT', `/api/users/${name}/avatar/use`, { use: pick }),
  saveSocials: (name: string, socials: Socials) => savedInTime<{ name: string; socials: Socials; rev?: number }>('PUT', `/api/users/${name}/socials`, socials),
  setPresence: (name: string, status: PresenceChoice) => savedInTime<{ status: PresenceChoice; presence: Presence }>('PUT', `/api/users/${name}/presence`, { status }),
  avatarUrl: (name: string, version: number) => `/api/users/${encodeURIComponent(name)}/avatar?v=${version}`,
  health: async (): Promise<Health> => {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.headers.get('content-type')?.includes('json')) throw new ApiError(`http ${res.status}`, res.status);
    return (await res.json()) as Health;
  },
  errors: (kind?: string, limit = 200) =>
    request<ClientError[]>('GET', `/api/errors?limit=${limit}${kind ? `&kind=${encodeURIComponent(kind)}` : ''}`, undefined, { report: false })
};

export function statusOf(err: unknown): number | undefined {
  return err instanceof ApiError ? err.status : undefined;
}

export const isOutOfRange = (err: unknown): boolean => statusOf(err) === 400;

export function refusedForSure(err: unknown): boolean {
  const status = statusOf(err) ?? 0;
  return status >= 400 && status < 500;
}

export function messageOf(err: unknown): string {
  return err instanceof Error ? readable(err) : String(err);
}

export function isMissingPage(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}
