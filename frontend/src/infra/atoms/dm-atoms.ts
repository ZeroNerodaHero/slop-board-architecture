import { atom } from 'jotai';

import { api, ApiError, type DmKeys, type DmLine, type DmShield, type DmShieldPending, type DmThread, type DmView, messageOf, type ShieldKey } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { askSoon } from '@/infra/ask-soon';
import { accountAtom, loginRefused, meAtom, onOwnRename, onViewerChange, refusedForMs, untilViewerSure, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { openUnlockSheet, shieldConfigAtom, shieldDmsAtom, shieldLocksAtom, shieldStateAtom, shieldStill, unlockSheetAtom, untilShieldStill } from '@/infra/atoms/shield-state';
import { keepDmWindow, keptDmWindow } from '@/infra/atoms/chat-layout-atoms';
import { openChatUnasked } from '@/infra/atoms/chat-unasked';
import { followingAtom } from '@/infra/atoms/follow-atoms';
import type { Presence } from '@/infra/atoms/presence-atoms';
import { anyAttached, type Attached, Attachments, idsOf, releaseAttached, type Sealing, wordsOf } from '@/infra/chat-attach';
import { audioOf, type ChatAudio } from '@/infra/chat-audio';
import { saidAs } from '@/infra/chat-said';
import { trimBlankLines } from '@/infra/code-text';
import { clampWords, type DmPrompt, FLASH_MS } from '@/infra/composer-state';
import { type ChatVideo, videoOf } from '@/infra/chat-video';
import { callMarkOf } from '@/infra/dm-call';
import { encodeEmotes } from '@/infra/emotes';
import { isMyPlaintext, isNotice, lockedLine, lockedLines, NO_MEDIA, pendingFromFrame, plainHere, type SealedState, sendRoute, type ShieldReqFrame, UNLOCK_FIRST, withoutLines } from '@/infra/shield/dm-logic';
import { LEFT_LINES, linesToKeep, MOST_LINES, olderToDrop, type Seen, seenRows, WINDOW_LINES } from '@/infra/chat-window';
import { forgetPictures } from '@/infra/forget-pictures';
import { LateChanges } from '@/infra/late-changes';
import { type Lines, linesCovered, lookAgain } from '@/infra/lines-covered';
import { type LinkEmbed, linkEmbedOf } from '@/infra/link-embed';
import { type Mascot, MASCOT_WORDS, mascotOf } from '@/infra/mascot';
import { eventsSteady, linkTookOver, onEvents } from '@/infra/events';
import { lastLogin } from '@/infra/login-mark';
import { MOBILE_QUERY } from '@/infra/mobile';
import { sizesOf } from '@/infra/picture-size';
import { readPace } from '@/infra/read-pace';
import { type FailedLine, failedLinesAtom, firstName, moveFailed, nextTurn, takeFailed, type Way } from '@/infra/failed-lines';
import { holdsKey, letGo, NO_DRAFT_KEPT_MS, type SendKey, sendKey } from '@/infra/send-key';
import { onePerKey } from '@/infra/one-per-key';
import { store } from '@/infra/store';
import { whileHidden } from '@/infra/while-hidden';
import { applyReaction, type Reaction, reacted, reactionsOf, redoReaction } from '@/shared-components/reaction-list';

export interface Dm {
  id: string;
  name: string;
  avatar: number | null;
  verified: boolean;
  bio: string;
  presence: Presence;
  unread: number;
  last?: DmLine;
  listed?: number;
  shieldOn?: boolean;
  has_page?: boolean;
}

export type Person = Omit<Dm, 'unread'>;

export interface Missed {
  id: number;
  from: string;
}

export interface Thread {
  lines: DmLine[];
  missed?: Missed[];
  came?: number;
  loaded: boolean;
  start: boolean;
  heard?: number;
  seam?: number;
  cut?: number;
  doubt?: number;
  shield?: DmShield;
  keys?: DmKeys;
  keysChanged?: boolean;
  verified?: boolean;
  flagged?: boolean;
  failed?: boolean;
  drawn?: boolean;
  asked?: string;
}

const PAGE = 50;
const NEWER_RETRY_MS = 3000;
const CHECK_GAP_MS = 10_000;
const NOTICE_MS = FLASH_MS;
const PROMPT_MS = 8000;
const LEARN_MS = 20_000;
export const NOT_LOADED = 'could not load the chat';

let sealing: Promise<typeof import('@/infra/shield/dm-crypto')> | null = null;
const sealer = () => (sealing ??= import('@/infra/shield/dm-crypto').catch((err: unknown) => {
  sealing = null;
  throw err;
}));
const loadShield = () => import('@/infra/atoms/shield-atoms').then((m) => m.loadShield());
let mediaLoad: Promise<typeof import('@/infra/shield/media')> | null = null;
const mediaMod = () => (mediaLoad ??= import('@/infra/shield/media').catch((err: unknown) => {
  mediaLoad = null;
  throw err;
}));

export type SealedParts = { images: unknown[]; video: unknown; audio: unknown };

export const shieldMediaAtom = atom((get) => get(shieldDmsAtom) && !!get(shieldConfigAtom)?.enabled.media);

const RESEND = 'attach that again';

export const dmsAtom = atom<Dm[]>([]);
export const shieldedDmsAtom = atom((get) => get(dmsAtom).filter((d) => d.shieldOn));
export const dmActiveAtom = atom<string | null>(null);
export const dmOpenAtom = atom(false);
export const dmSheetAtom = atom(false);
export const chatsFirstAtom = atom(false);
export const dmThreadsAtom = atom<Record<string, Thread>>({});
export const dmDeletedAtom = atom<ReadonlySet<number>>(new Set<number>());
export interface DmNotice {
  words: string;
  at: number;
  retry?: () => void;
}

export const dmNoticeAtom = atom<DmNotice | null>(null);
export const dmPromptAtom = atom<Record<string, DmPrompt>>({});

export const dmResultsAtom = atom<{ name: string; query: string; lines: DmLine[] } | null>(null);
export const dmReadingAtom = atom<string | null>(null);
export const dmJumpAtom = atom<{ name: string; id: number; n: number } | null>(null);
let jumps = 0;
let asks = 0;

let restoredFor: string | null = null;

type Heard = 'state' | 'failed' | 'past';
type Reads = 'newest' | 'older' | 'newer' | 'again';

interface Load {
  heard: Promise<Heard>;
  hear: (what: Heard) => void;
  done: Promise<void>;
  end: () => void;
  late: boolean;
  reads: Reads;
  latest: boolean;
  again: boolean;
  live: DmLine[];
  cut: boolean;
  error?: unknown;
}

const loading = new Map<string, Load>();
const askedAhead = new Map<string, string>();
const newerRetryAt = new Map<string, number>();
const lateDms = new LateChanges<DmLine>();
let links = 0;
let listAsks = 0;
let listShown = 0;
interface ListAsk {
  account: number;
  busy: boolean;
  again: boolean;
}

let listAsked: ListAsk | null = null;
interface Read {
  id: number;
  asks: number;
}

const reads = new Map<string, Read>();
const listSoon = askSoon(() => {
  if (listAsked?.busy) listAsked.again = true;
  else void loadDms();
});

const liveAfter = ({ live }: Load, page: DmLine[]): DmLine[] => live.filter((l) => l.id > (page.at(-1)?.id ?? 0));

function reading(name: string): boolean {
  const load = loading.get(name);
  return !!load && load.reads !== 'again';
}

function startLoad(name: string, reads: Reads): Load {
  let hear!: Load['hear'];
  let end!: Load['end'];
  const heard = new Promise<Heard>((tell) => (hear = tell));
  const done = new Promise<void>((tell) => (end = tell));
  const load: Load = { heard, hear, done, end, late: false, reads, latest: false, again: false, live: [], cut: false };
  loading.set(name, load);
  return load;
}
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

export function find(name: string): Dm | undefined {
  return store.get(dmsAtom).find((d) => d.name === name);
}

function upsert(person: Person, unread?: number) {
  const dms = store.get(dmsAtom);
  const there = dms.find((d) => d.name === person.name);
  if (there)
    store.set(
      dmsAtom,
      dms.map((d) => (d.name === person.name ? { ...d, ...person, id: person.id || d.id, unread: unread ?? d.unread } : d))
    );
  else store.set(dmsAtom, [...dms, { ...person, unread: unread ?? 0 }]);
}

function setUnread(name: string, unread: number) {
  const dms = store.get(dmsAtom);
  if (dms.some((d) => d.name === name && d.unread !== unread))
    store.set(
      dmsAtom,
      dms.map((d) => (d.name === name ? { ...d, unread } : d))
    );
}

function personFor(name: string): Person {
  const row = store.get(followingAtom)?.find((f) => f.name === name);
  return row
    ? { id: '', name, avatar: row.avatar, verified: row.verified, bio: row.bio, presence: row.presence }
    : { id: '', name, avatar: null, verified: true, bio: '', presence: 'offline' };
}

let shown = false;
const noLines: Lines = () => null;
let shownLines = noLines;
let readOwed: number | null = null;
let readGoing: Read | null = null;
let readLost: string | null = null;
const readTurns = readPace<Read>(sendRead, (_, newer) => newer);
const readAgain = askAgain(
  () => {
    const name = store.get(dmActiveAtom)!;
    const seen = viewingDm(name) ? store.get(dmThreadsAtom)[name]?.heard : Math.max(readGoing?.id ?? 0, reads.get(name)?.id ?? 0);
    readUpTo(name, seen, readTurns.markNow);
  },
  () => viewerSure() && drawn(store.get(dmActiveAtom) ?? '')
);
const readOnceUncovered = lookAgain(() => {
  const name = store.get(dmActiveAtom);
  if (name && find(name)?.unread && drawn(name)) markRead(name);
});

function stopReadAgain() {
  readGoing = null;
  readLost = null;
  readAgain.stop();
}

const readLostHeard = new Set<() => void>();

export function onDmReadLost(heard: () => void) {
  readLostHeard.add(heard);
}

function newAgain(name: string) {
  listSoon.unsure(name);
  for (const heard of readLostHeard) heard();
}

function readsLeft() {
  readTurns.flush();
  if (readLost) newAgain(readLost);
  stopReadAgain();
}
store.sub(accountAtom, stopReadAgain);
for (const changed of [dmActiveAtom, dmOpenAtom]) store.sub(changed, readsLeft);
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) readAgain.returned();
});

export function dmsShown(lines: Lines = noLines): () => void {
  shown = true;
  shownLines = lines;
  const active = store.get(dmActiveAtom);
  const owed = readOwed === store.get(accountAtom);
  readOwed = null;
  if (owed && active && drawn(active)) markRead(active);
  openAgain.returned();
  return () => {
    shown = false;
    shownLines = noLines;
    readsLeft();
  };
}

function onScreen(name: string): boolean {
  return shown && store.get(dmOpenAtom) && store.get(dmActiveAtom) === name && document.visibilityState === 'visible';
}

const whole = (thread: Thread | undefined): boolean => !!thread?.loaded && thread.seam === undefined;

function drawn(name: string): boolean {
  return onScreen(name) && whole(store.get(dmThreadsAtom)[name]);
}

const covered = (name: string): boolean => store.get(dmResultsAtom)?.name === name || linesCovered(shownLines);

export function viewingDm(name: string): boolean {
  return drawn(name) && !covered(name);
}

export function viewOf(name: string): DmView {
  return viewingDm(name) ? { viewing: true, seen: store.get(dmThreadsAtom)[name]?.heard ?? 0 } : { viewing: false };
}

export function openDm(person: Person) {
  upsert(person);
  store.set(dmActiveAtom, person.name);
  store.set(dmOpenAtom, true);
  void loadThread(person.name);
  markRead(person.name);
}

export function openDmWith(name: string) {
  openDm(find(name) ?? personFor(name));
}

export function selectDm(name: string) {
  if (!find(name)) return;
  store.set(dmActiveAtom, name);
  void loadThread(name);
  markRead(name);
}

export function removeDm(name: string) {
  const dms = store.get(dmsAtom);
  const at = dms.findIndex((d) => d.name === name);
  if (at < 0) return;
  const rest = dms.filter((d) => d.name !== name);
  store.set(dmsAtom, rest);
  if (store.get(dmActiveAtom) === name) {
    const next = rest[Math.min(at, rest.length - 1)]?.name ?? null;
    store.set(dmActiveAtom, next);
    if (next) {
      void loadThread(next);
      if (drawn(next)) markRead(next);
    }
  }
  if (store.get(dmResultsAtom)?.name === name) clearDmResults();
}

export function showDms() {
  store.set(dmOpenAtom, true);
  const active = store.get(dmActiveAtom) ?? store.get(dmsAtom)[0]?.name;
  if (active) selectDm(active);
}

function openList(chatsFirst: boolean) {
  store.set(chatsFirstAtom, chatsFirst);
  store.set(dmActiveAtom, null);
  store.set(dmOpenAtom, true);
}

export function openChats() {
  openList(false);
}

export function openDmList() {
  openList(true);
}

export function hideDms() {
  store.set(dmOpenAtom, false);
}

export function pickDm() {
  store.set(dmActiveAtom, null);
}

export function closeAllDms() {
  restoredFor = null;
  readTurns.forget();
  store.set(dmsAtom, []);
  store.set(dmActiveAtom, null);
  store.set(dmOpenAtom, false);
  store.set(dmThreadsAtom, {});
  store.set(dmDeletedAtom, new Set<number>());
  for (const attach of dmAttachments.values()) attach.clear();
  dmAttachments.clear();
  clearDmNotice();
  store.set(dmPromptAtom, {});
  store.set(dmResultsAtom, null);
  store.set(dmJumpAtom, null);
  loading.clear();
  newerRetryAt.clear();
  stopChecks();
  reads.clear();
  listSoon.stop();
  askedAhead.clear();
  void sealing?.then((s) => s.forgetKeys());
  asks++;
}

const heldIn = (thread: Thread | undefined): Missed[] => [...(thread?.lines ?? []), ...(thread?.missed ?? [])];

function cameSince(name: string, above: number, before: Record<string, Thread>): Missed[] {
  const had = new Set(heldIn(before[name]).map((l) => l.id));
  return heldIn(store.get(dmThreadsAtom)[name]).filter((l) => l.id > above && !had.has(l.id));
}

function newestOf(name: string, last: DmLine | undefined, came: Missed | undefined): DmLine | undefined {
  if (!came || came.id <= (last?.id ?? 0)) return last;
  const known = find(name)?.last;
  return store.get(dmThreadsAtom)[name]?.lines.find((l) => l.id === came.id) ?? (known && known.id > (last?.id ?? 0) ? known : last);
}

const newestLine = (thread: Thread | undefined): DmLine | undefined => (thread?.missed ? undefined : thread?.lines.at(-1));

export function lastLine({ last, listed = 0 }: Dm, thread: Thread | undefined): DmLine | undefined {
  const held = newestLine(thread);
  return held && (!last || held.id === last.id || held.id > Math.max(last.id, listed)) ? held : last;
}

function readSince(name: string, ask: number): number {
  const read = reads.get(name);
  return read && read.asks >= ask ? read.id : 0;
}

function unreadOf({ name, unread, last }: DmThread, ask: number, before: Record<string, Thread>): number {
  const newest = last?.id ?? 0;
  const upTo = readSince(name, ask);
  const came = cameSince(name, Math.max(newest, upTo), before).filter((l) => l.from === name);
  return (upTo > 0 && upTo >= newest ? 0 : unread) + came.length;
}

function readMeanwhile({ name, unread, last }: DmThread, ask: number): boolean {
  const read = reads.get(name);
  return unread > 0 && !!read && read.asks !== Infinity && read.asks >= ask && (last?.id ?? 0) > read.id;
}

function cutMeanwhile({ name, last }: DmThread, ask: number, before: Record<string, Thread>): boolean {
  return (store.get(dmThreadsAtom)[name]?.cut ?? 0) > Math.max(before[name]?.cut ?? 0, last?.id ?? 0, readSince(name, ask));
}

const listAgain = askAgain(
  () => void loadDms(),
  () => !!store.get(meAtom) && viewerSure()
);
onViewerChange(listAgain.stop);
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) listAgain.returned();
});

export async function loadDms(): Promise<void> {
  const me = store.get(meAtom);
  if (!me) return;
  const login = lastLogin();
  const ask = ++listAsks;
  const mine: ListAsk = { account: store.get(accountAtom), busy: true, again: false };
  listAsked = mine;
  const before = store.get(dmThreadsAtom);
  const stale = () => store.get(meAtom) !== me || mine.account !== store.get(accountAtom);
  let list;
  const late = lateDms.open();
  const again = listAgain.missing();
  listAgain.asking();
  try {
    list = await api.dms(again);
  } catch (err) {
    if (mine.again) askListAgain(mine);
    else if (mine === listAsked && !stale() && !listAgain.missed(err)) listAgain.stop();
    return;
  } finally {
    late.close();
    mine.busy = false;
  }
  if (stale() || ask < listShown) return;
  if (login !== lastLogin() || !viewerSure()) {
    if (mine === listAsked) listAgain.missed(null);
    return;
  }
  if (mine === listAsked) listAgain.stop();
  listShown = ask;
  let gone = false;
  const have = store.get(dmsAtom);
  const uncounted = new Set(list.filter((t) => find(t.name) && cutMeanwhile(t, ask, before)).map((t) => t.name));
  const crossed = list.filter((t) => uncounted.has(t.name) || readMeanwhile(t, ask));
  const fresh: Dm[] = list.map((t) => {
    const [last] = t.last ? late.redo([lineOf(t.last)]) : [];
    const lost = !!t.last && !last;
    const stays = lost || uncounted.has(t.name);
    const here = stays ? have.find((d) => d.name === t.name) : undefined;
    gone ||= lost;
    return {
      id: t.id,
      name: t.name,
      avatar: t.avatar,
      verified: t.verified,
      bio: t.bio,
      presence: t.presence,
      unread: stays ? (here?.unread ?? 0) : unreadOf(t, ask, before),
      listed: stays ? here?.listed : heldIn(before[t.name]).at(-1)?.id,
      last: stays ? here?.last : newestOf(t.name, last, cameSince(t.name, last?.id ?? 0, before).at(-1)),
      shieldOn: t.shield_on,
      has_page: t.has_page
    };
  });
  const names = new Set(fresh.map((d) => d.name));
  store.set(dmsAtom, [...fresh, ...have.filter((d) => !names.has(d.name))]);
  if (restoredFor !== me) restoreDmWindow(me);
  const active = store.get(dmActiveAtom);
  if (active && drawn(active) && find(active)?.unread) markRead(active);
  for (const d of fresh) if (d.last?.sealed) openLast(d.name, d.last);
  if (gone) void loadDms();
  else if (mine.again) askListAgain(mine);
  else for (const { name } of crossed) listSoon.unsure(name);
}

function askListAgain(was: ListAsk | null) {
  if (was === listAsked && was?.account === store.get(accountAtom)) void loadDms();
}

function renamedLine(line: DmLine, was: string, now: string): DmLine {
  const name = (one: string) => (one === was ? now : one);
  return {
    ...line,
    from: name(line.from),
    ...(line.reply?.from === was ? { reply: { ...line.reply, from: now } } : {}),
    ...(line.reactions ? { reactions: line.reactions.map((one) => ({ ...one, who: one.who.map(name) })) } : {})
  };
}

function sinceRenamed(lines: DmLine[], was: string | null | undefined): DmLine[] {
  const now = store.get(meAtom);
  return was && now && was !== now ? lines.map((line) => renamedLine(line, was, now)) : lines;
}

function askThreadsAgain(emptyStays = false) {
  const threads = store.get(dmThreadsAtom);
  const active = store.get(dmActiveAtom);
  const stays = (name: string, t: Thread) => emptyStays && name === active && t.loaded && t.lines.length === 0 && !reading(name);
  store.set(dmThreadsAtom, Object.fromEntries(Object.entries(threads).map(([name, t]) => [name, { ...t, loaded: stays(name, t), drawn: t.drawn && t.lines.length > 0, seam: lastHeard(t) ?? 0 }])));
  if (active) void (store.get(dmThreadsAtom)[active]?.loaded ? fetchThread(active, true) : loadThread(active));
}

onOwnRename((was, now) => {
  links++;
  const kept = keptDmWindow(was);
  if (kept) keepDmWindow({ ...kept, me: now });
  if (restoredFor === was) restoredFor = now;
  const renamed = (line: DmLine) => renamedLine(line, was, now);
  store.set(dmThreadsAtom, Object.fromEntries(Object.entries(store.get(dmThreadsAtom)).map(([name, t]) => [name, { ...t, lines: t.lines.map(renamed) }])));
  store.set(
    dmsAtom,
    store.get(dmsAtom).map((d) => (d.last ? { ...d, last: renamed(d.last) } : d))
  );
  const results = store.get(dmResultsAtom);
  if (results) store.set(dmResultsAtom, { ...results, lines: results.lines.map(renamed) });
  askThreadsAgain();
});

function restoreDmWindow(me: string) {
  restoredFor = me;
  const kept = keptDmWindow(me);
  if (kept && !store.get(dmOpenAtom)) {
    if (kept.active && find(kept.active)) store.set(dmActiveAtom, kept.active);
    openChatUnasked(() => {
      if (kept.open && !kept.active && window.matchMedia(MOBILE_QUERY).matches) openChats();
      else if (kept.open) showDms();
    });
  }
  keepWindow();
}

function keepWindow() {
  const me = store.get(meAtom);
  if (!me || restoredFor !== me) return;
  keepDmWindow({ me, open: store.get(dmOpenAtom), active: store.get(dmActiveAtom) });
}
store.sub(dmOpenAtom, keepWindow);
store.sub(dmActiveAtom, keepWindow);
store.sub(dmOpenAtom, () => {
  if (!store.get(dmOpenAtom)) store.set(chatsFirstAtom, false);
});

function letGoOf(was: DmLine[], now: DmLine[]) {
  if (was.length === 0 || (was[0]!.id === now[0]?.id && was.at(-1)!.id === now.at(-1)?.id)) return;
  const kept = new Set(now.map((l) => l.id));
  forgetPictures(was.filter((l) => !kept.has(l.id)));
}

function putThread(name: string, now: Thread) {
  const threads = store.get(dmThreadsAtom);
  store.set(dmThreadsAtom, { ...threads, [name]: now });
  letGoOf(threads[name]?.lines ?? [], now.lines);
}

function cutBy(was: Thread | undefined, { lines, cut = 0 }: Pick<Thread, 'lines' | 'cut'>): number {
  const first = lines[0]?.id ?? Infinity;
  const top = was?.lines[0]?.id ?? was?.missed?.[0]?.id ?? Infinity;
  return Math.max(was?.cut ?? 0, cut, top < first ? heldIn(was).findLast((l) => l.id < first)!.id : 0);
}

function setThread(name: string, next: (prev: Thread | undefined) => Thread) {
  const was = store.get(dmThreadsAtom)[name];
  const now = next(was);
  putThread(name, { ...now, cut: cutBy(was, now) });
}

const unmarked = (prev: Thread | undefined, keys: Thread['keys']): Partial<Thread> => (prev?.verified && keys?.them && keys.them.kid !== prev.keys?.them?.kid ? { verified: false } : {});

export function patchThread(name: string, patch: Partial<Thread>) {
  const threads = store.get(dmThreadsAtom);
  const thread = threads[name];
  if (thread) store.set(dmThreadsAtom, { ...threads, [name]: { ...thread, ...unmarked(thread, patch.keys), ...patch } });
}

export function patchShield(name: string, patch: Partial<DmShield>) {
  const now = store.get(dmThreadsAtom)[name]?.shield;
  const next: DmShield = { ...(now ?? { on: false, by: null, at: null }), ...patch };
  if (next.on && next.pending) next.pending = null;
  patchThread(name, { shield: next });
  if (patch.on !== undefined) {
    const dms = store.get(dmsAtom);
    if (dms.some((d) => d.name === name && !!d.shieldOn !== patch.on)) store.set(dmsAtom, dms.map((d) => (d.name === name ? { ...d, shieldOn: patch.on } : d)));
  }
}

const shownDm = () => (store.get(dmOpenAtom) ? store.get(dmActiveAtom) : null);
let showing = shownDm();
let leaves = 0;
const openAgain = askAgain(
  () => void fetchThread(showing!, false, false, true),
  () => showing !== null && onScreen(showing) && viewerSure()
);
store.sub(accountAtom, openAgain.stop);
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) openAgain.returned();
});

const readsBack = (name: string): boolean => name === showing && (store.get(dmReadingAtom) === name || !!store.get(dmThreadsAtom)[name]?.missed);

const seenIn = (name: string): Seen | null => (name === showing ? seenRows(shownLines()) : null);

function newestLines(thread: Thread, most: number): Thread {
  return thread.lines.length > most ? { ...thread, lines: thread.lines.slice(-most), start: false } : thread;
}

function withoutNewest(name: string, thread: Thread): Thread {
  const keep = linesToKeep(thread.lines, seenIn(name));
  const gone = thread.lines.slice(keep);
  if (gone.length === 0) return thread;
  const read = reads.get(name)?.id ?? 0;
  if (!thread.missed) noteLast(name, gone.at(-1)!);
  loading.get(name)?.live.push(...gone);
  return { ...thread, lines: thread.lines.slice(0, keep), missed: [...gone.filter((l) => l.id > read).map(({ id, from }) => ({ id, from })), ...(thread.missed ?? [])] };
}

function withoutOldest(name: string, thread: Thread): Thread {
  const cut = olderToDrop(thread.lines, seenIn(name));
  return cut > 0 ? { ...thread, lines: thread.lines.slice(cut), start: false } : thread;
}

const doubtful = (thread: Thread | undefined): boolean => thread?.doubt !== undefined && (thread.lines[0]?.id ?? Infinity) < thread.doubt;

function withoutDoubted(name: string, thread: Thread): Thread {
  const { doubt } = thread;
  if (doubt === undefined) return thread;
  if (!doubtful(thread)) return { ...thread, doubt: undefined };
  const lines = thread.lines.filter((l) => l.id >= doubt);
  return name === showing || lines.length === 0 ? thread : { ...thread, lines, start: false, doubt: undefined };
}

function fitted(name: string, held: Thread): Thread {
  const thread = withoutDoubted(name, held);
  if (thread.missed) return thread;
  if (name !== showing) return newestLines(thread, LEFT_LINES);
  if (store.get(dmReadingAtom) !== name) return newestLines(thread, WINDOW_LINES);
  if (thread.lines.length <= MOST_LINES) return thread;
  const lower = withoutOldest(name, thread);
  return lower.lines.length <= MOST_LINES ? lower : withoutNewest(name, thread);
}

function noteLast(name: string, line: DmLine) {
  const dms = store.get(dmsAtom);
  if (dms.some((d) => d.name === name && line.id > (d.last?.id ?? 0))) store.set(dmsAtom, dms.map((d) => (d.name === name ? { ...d, last: line } : d)));
}

function noteSaid(name: string, gone: DmLine[]) {
  const place = dmPlace(name);
  for (const waits of store.get(failedLinesAtom)) {
    if (waits.place !== place || !saidIn(gone, waits)) continue;
    const line = takeFailed((one) => one === waits);
    if (line) releaseAttached(line);
  }
}

function holdThread(name: string, next: (prev: Thread | undefined) => Thread) {
  const grown = next(store.get(dmThreadsAtom)[name]);
  const held = fitted(name, grown);
  const first = held.lines[0]?.id ?? Infinity;
  const load = loading.get(name);
  if (load && held.lines[0] !== grown.lines[0]) load.cut = true;
  setThread(name, () => (held === grown ? held : { ...held, cut: cutBy(grown, held) }));
  if (held !== grown && !held.missed) noteSaid(name, grown.lines.filter((l) => l.id < first));
}

export function settleDm(name: string) {
  const thread = store.get(dmThreadsAtom)[name];
  if (thread && fitted(name, thread) !== thread) holdThread(name, () => thread);
}

function leaveThread(name: string) {
  newerRetryAt.delete(name);
  const load = loading.get(name);
  if (load && load.reads !== 'newest') loading.delete(name);
  const thread = store.get(dmThreadsAtom)[name];
  if (!thread?.missed) return settleDm(name);
  setThread(name, () => ({ ...thread, lines: [], missed: undefined, loaded: false, start: false, drawn: false, seam: undefined, doubt: undefined }));
  if (find(name) && store.get(meAtom)) void loadThread(name);
}

function noteLeft() {
  const left = showing;
  showing = shownDm();
  if (left === null || left === showing) return;
  leaves++;
  openAgain.stop();
  leaveThread(left);
}
for (const changed of [dmOpenAtom, dmActiveAtom]) store.sub(changed, noteLeft);

type RawLine = Omit<DmLine, 'images' | 'sizes' | 'call' | 'embed' | 'kind' | 'mascot' | 'sealed' | 'notice' | 'lock'> & {
  images?: unknown;
  sizes?: unknown;
  call?: unknown;
  embed?: unknown;
  kind?: unknown;
  mascot?: unknown;
  sealed?: unknown;
  notice?: unknown;
  embed_hidden?: unknown;
};

export function lineOf(line: RawLine): DmLine {
  const shielded = shieldedOf(line);
  return shielded ? { ...plainLineOf({ ...line, sealed: undefined, notice: undefined }), ...shielded } : plainLineOf(line);
}

function shieldedOf(line: RawLine): Partial<DmLine> | null {
  const notice = isNotice(line.notice) ? line.notice : null;
  const sealed = line.sealed && typeof line.sealed === 'object' && !Array.isArray(line.sealed) ? line.sealed : null;
  if (!notice && !sealed) return null;
  return {
    text: '',
    reply: null,
    ...(notice ? { notice } : {}),
    ...(sealed ? { sealed, lock: 'pending' as SealedState } : {}),
    ...(sealed && line.embed_hidden === true ? { embedHidden: true } : {})
  };
}

function plainLineOf(line: RawLine): DmLine {
  const images = Array.isArray(line.images) ? line.images.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  const sizes = sizesOf(line.sizes);
  const reply = line.reply && typeof line.reply === 'object' && typeof line.reply.id === 'number' ? line.reply : null;
  const video = videoOf(line.video);
  const audio = audioOf(line.audio);
  const mentions = Array.isArray(line.mentions) ? line.mentions.filter((m): m is string => typeof m === 'string') : [];
  const call = callMarkOf(line.call);
  const embed = linkEmbedOf(line.embed);
  const mascot = mascotOf(line.kind, line.mascot);
  const base = {
    id: line.id,
    from: line.from,
    text: mascot && !line.text ? MASCOT_WORDS : line.text,
    at: line.at,
    images,
    reply,
    ...(sizes ? { sizes } : {}),
    ...(video ? { video } : {}),
    ...(audio ? { audio } : {}),
    ...(mentions.length > 0 ? { mentions } : {}),
    ...(call ? { call } : {}),
    ...(embed ? { embed } : {}),
    ...mascot
  };
  return 'reactions' in line ? { ...base, reactions: reactionsOf(line.reactions) } : base;
}

function merge(a: DmLine[], b: DmLine[]): DmLine[] {
  const byId = new Map<number, DmLine>();
  for (const line of a) byId.set(line.id, line);
  for (const line of b) {
    const had = byId.get(line.id);
    let next = line;
    if (had && line.reactions === undefined) next = { ...next, ...(had.reactions ? { reactions: had.reactions } : {}), ...(had.embed !== undefined ? { embed: had.embed } : {}) };
    if (had?.lock && had.lock !== 'pending' && line.lock === 'pending')
      next = { ...next, text: had.text, reply: had.reply, lock: had.lock, ...(had.mentions ? { mentions: had.mentions } : {}), ...(had.skew ? { skew: true } : {}) };
    byId.set(line.id, next);
  }
  return [...byId.values()].sort((x, y) => x.id - y.id);
}

const moment = (): string => [eventsSteady(), links, store.get(meAtom), lastLogin()].join(' ');

function knownOn(name: string): boolean | null {
  const thread = store.get(dmThreadsAtom)[name];
  if (thread?.shield?.on) return thread.keys ? true : null;
  return eventsSteady() && viewerSure() && thread?.asked === moment() ? false : null;
}

export async function loadThread(name: string): Promise<void> {
  if (store.get(dmThreadsAtom)[name]?.loaded) return;
  if (reading(name)) return showLoading(name);
  await fetchThread(name);
}

function showLoading(name: string) {
  const load = loading.get(name)!;
  if (!load.again) return;
  load.again = false;
  patchThread(name, { failed: false });
}

export function askAhead(name: string) {
  if (!store.get(dmThreadsAtom)[name]?.loaded || reading(name) || !eventsSteady() || !viewerSure() || knownOn(name) !== null) return;
  if (askedAhead.get(name) === moment()) return;
  askedAhead.set(name, moment());
  void fetchThread(name, true);
}

export async function latestDm(name: string): Promise<boolean> {
  const away = () => !!store.get(dmThreadsAtom)[name]?.missed;
  if (!away()) return true;
  const load = loading.get(name);
  if (load?.reads === 'newest' && !load.late) {
    load.latest = true;
    await load.done;
  } else {
    loading.delete(name);
    await fetchThread(name, true, true);
  }
  return !away();
}

const lastHeard = (thread: Thread | undefined) => thread?.seam ?? thread?.heard;

function newerShield(prev: DmShield | undefined, was: DmShield | undefined, answer: DmShield): DmShield {
  return prev && prev !== was && (prev.at ?? 0) > (answer.at ?? 0) ? { ...answer, on: prev.on, by: prev.by, at: prev.at, ...(prev.on ? { pending: null } : {}) } : answer;
}

async function fetchThread(name: string, quiet = false, latest = false, again = false): Promise<void> {
  if (reading(name) && !loading.get(name)!.late) return;
  const me = store.get(meAtom);
  const account = store.get(accountAtom);
  const link = links;
  const held = (store.get(dmThreadsAtom)[name]?.lines ?? []).map((l) => l.id);
  const asked = moment();
  const was = store.get(dmThreadsAtom)[name]?.shield;
  const load = startLoad(name, 'newest');
  load.latest = latest;
  load.again = again;
  if (name === showing) openAgain.asking();
  const passed = () => store.get(accountAtom) !== account || loading.get(name) !== load;
  const late = lateDms.open();
  if (!again && store.get(dmThreadsAtom)[name]?.failed) patchThread(name, { failed: false });
  try {
    const answer = await api.dmThread(name, undefined, again);
    if (passed()) return;
    const stateOf = (prev: Thread | undefined): Partial<Thread> => ({
      asked,
      ...(answer.shield ? { shield: newerShield(prev?.shield, was, answer.shield) } : {}),
      ...(answer.keys ? { keys: answer.keys, ...unmarked(prev, answer.keys) } : {})
    });
    let lines = answer.lines.map(lineOf);
    let page = lines;
    let start = lines.length < PAGE;
    let long = false;
    const there = new Map(lines.map((l) => [l.id, l.from]));
    const apart = () => !start && page[0]!.id > (lastHeard(store.get(dmThreadsAtom)[name]) ?? Infinity);
    while (apart() && !load.latest && readsBack(name)) {
      patchThread(name, stateOf(store.get(dmThreadsAtom)[name]));
      if (answer.keys) void checkPeerKey(name, answer.keys.them);
      load.hear('state');
      page = (await api.dmThread(name, page[0]!.id, again)).lines.map(lineOf);
      if (passed()) return;
      start = page.length < PAGE;
      for (const l of page) there.set(l.id, l.from);
      long ||= lines.length + page.length > MOST_LINES;
      if (!long) lines = [...page, ...lines];
    }
    const early = link !== links;
    const first = page[0]?.id ?? lines[0]?.id ?? 0;
    const from = apart() ? lines[0]!.id : 0;
    const fresh = late.redo(sinceRenamed(lines, me));
    holdThread(name, (prev) => {
      const doubt = early ? prev?.doubt : start && !long ? undefined : prev?.seam === undefined ? prev?.doubt : lines[0]?.id;
      const only = load.latest && doubt !== undefined;
      const past = (prev?.lines ?? []).filter((l) => !only || l.id >= doubt);
      const known = new Set(heldIn(prev).map((l) => l.id));
      const since = lastHeard(prev) ?? prev?.lines.at(-1)?.id ?? Infinity;
      const came = [...there].filter(([id]) => id > since && !known.has(id)).map(([id, from]) => ({ id, from })).sort((x, y) => x.id - y.id);
      const [top, end] = [past[0]?.id ?? 0, past.at(-1)?.id ?? 0];
      const apartNow = !!prev?.missed && fresh.length > 0 && fresh[0]!.id > end;
      const away = !load.latest && past.length > 0 && readsBack(name) && (long || !!prev?.missed);
      const live = late.redo(sinceRenamed(liveAfter(load, lines), me));
      const gap = came.find(({ id }) => id > top)?.id ?? Infinity;
      const kept = past.filter((l) => l.id < gap);
      const below = past.filter((l) => l.id > gap);
      if (away && below.length > 0) noteNewest(name, below.at(-1)!);
      return {
        ...prev,
        lines: away ? merge(kept, fresh.filter((l) => known.has(l.id) && l.id >= top && l.id <= end && l.id < gap)) : merge(merge(apartNow ? [] : past.filter((l) => l.id >= from), fresh), live),
        missed: away ? [...(prev?.missed ?? []), ...came, ...below.map(({ id, from }) => ({ id, from }))].sort((x, y) => x.id - y.id) : undefined,
        came: (prev?.came ?? 0) + came.length,
        loaded: !early,
        drawn: true,
        start: away ? !!prev?.start : prev?.missed && !apartNow && !only ? prev.start || start : start,
        failed: false,
        heard: Math.max(prev?.heard ?? 0, lines.at(-1)?.id ?? 0),
        seam: early ? (prev?.seam ?? lines.at(-1)?.id) : undefined,
        doubt,
        ...stateOf(prev)
      };
    });
    if (name === showing) openAgain.stop();
    load.hear('state');
    for (const id of held) if (!there.has(id) && (start || id >= first)) hearGone(name, id);
    if (answer.keys) void checkPeerKey(name, answer.keys.them);
    if (store.get(dmThreadsAtom)[name]?.missed && lines.length > 0) {
      const [newest] = late.redo(sinceRenamed([lines.at(-1)!], me));
      if (newest) noteNewest(name, newest);
    }
    openPage(name);
    if (drawn(name)) markRead(name);
    else if (early && onScreen(name) && !covered(name)) readUpTo(name, lines.at(-1)?.id);
  } catch (err) {
    if (passed()) return;
    load.error = err;
    if (name === showing && (whole(store.get(dmThreadsAtom)[name]) || !openAgain.missed(err))) openAgain.stop();
    if (whole(store.get(dmThreadsAtom)[name])) {
      if (load.latest) showDmNotice(`chat not loaded: ${messageOf(err)}`);
      if (quiet || load.latest) return;
    }
    setThread(name, (prev) => ({ ...prev, lines: prev?.lines ?? [], loaded: whole(prev), start: prev?.start ?? false, failed: true }));
    const failed = store.get(dmThreadsAtom)[name];
    if ((!load.again || load.latest) && (failed?.loaded || (failed?.lines.length && failed.drawn))) showDmNotice(`chat not loaded: ${messageOf(err)}`);
  } finally {
    late.close();
    load.hear('failed');
    doneLoading(name, link, load);
  }
}

function doneLoading(name: string, link: number, load: Load) {
  load.end();
  if (loading.get(name) !== load) return;
  loading.delete(name);
  if (link !== links && store.get(dmActiveAtom) === name) void loadThread(name);
  else if (load.reads !== 'again') checkHeld();
}

async function readPage<T>(name: string, reads: Exclude<Reads, 'newest'>, ask: (landed: () => boolean, me: string | null | undefined, late: ReturnType<typeof lateDms.open>, load: Load) => Promise<T>, failed: (err: unknown) => T): Promise<T> {
  const me = store.get(meAtom);
  const account = store.get(accountAtom);
  const link = links;
  const load = startLoad(name, reads);
  const late = lateDms.open();
  const landed = () => store.get(accountAtom) === account && loading.get(name) === load;
  try {
    return await ask(landed, me, late, load);
  } catch (err) {
    if (landed() && reads !== 'again') showDmNotice(`lines not loaded: ${messageOf(err)}`);
    return failed(err);
  } finally {
    late.close();
    load.hear('past');
    doneLoading(name, link, load);
  }
}

export async function loadOlderDm(name: string): Promise<boolean | null> {
  const thread = store.get(dmThreadsAtom)[name];
  const oldest = thread?.lines[0];
  if (!thread?.loaded || thread.start || !oldest || reading(name)) return false;
  return readPage<boolean | null>(
    name,
    'older',
    async (landed, me, late, load) => {
      const lines = (await api.dmThread(name, oldest.id)).lines.map(lineOf);
      if (!landed()) return false;
      if (load.cut) return null;
      holdThread(name, (prev) => withoutNewest(name, { ...prev, lines: merge(late.redo(sinceRenamed(lines, me)), prev?.lines ?? []), loaded: prev?.loaded ?? false, start: lines.length < PAGE }));
      openPage(name);
      return lines.length > 0;
    },
    () => false
  );
}

function reachedNewest(prev: Thread | undefined, page: DmLine[]): boolean {
  return page.length < PAGE || page.at(-1)!.id >= Math.max(prev?.heard ?? 0, prev?.missed?.at(-1)?.id ?? 0);
}

export async function loadNewerDm(name: string): Promise<boolean> {
  const thread = store.get(dmThreadsAtom)[name];
  const newest = thread?.lines.at(-1);
  if (!thread?.loaded || !thread.missed || reading(name) || Date.now() < (newerRetryAt.get(name) ?? 0)) return false;
  if (!newest) return latestDm(name);
  return readPage(
    name,
    'newer',
    async (landed, me, late, load) => {
      const lines = (await api.dmThreadAfter(name, newest.id)).lines.map(lineOf);
      if (!landed()) return false;
      newerRetryAt.delete(name);
      holdThread(name, (prev) => {
        const joined = reachedNewest(prev, lines);
        const more = late.redo(sinceRenamed([...lines, ...(joined ? liveAfter(load, lines) : [])], me));
        const missed = prev?.missed?.filter((l) => l.id > (lines.at(-1)?.id ?? 0));
        return withoutOldest(name, { ...prev, lines: merge(prev?.lines ?? [], more), missed: joined ? undefined : missed, loaded: prev?.loaded ?? false, start: prev?.start ?? false });
      });
      openPage(name);
      return true;
    },
    () => {
      newerRetryAt.set(name, Date.now() + NEWER_RETRY_MS);
      return false;
    }
  );
}

let checked: { name: string; at: number } | null = null;
let checkTimer: ReturnType<typeof setTimeout> | null = null;
const checkShown = whileHidden(checkHeld);
const checkAgain = askAgain(checkHeld, eventsSteady);

function stopChecks() {
  checked = null;
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = null;
  checkShown.drop();
  checkAgain.stop();
}

function checkHeld() {
  const wait = checked && checked.name === showing ? checked.at + CHECK_GAP_MS - Date.now() : 0;
  if (wait <= 0) checkHeldNow();
  else if (showing && doubtful(store.get(dmThreadsAtom)[showing])) checkTimer ??= setTimeout(checkHeldNow, wait);
}

function checkHeldNow() {
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = null;
  const name = showing;
  if (!name || !doubtful(store.get(dmThreadsAtom)[name])) return checkAgain.stop();
  if (!store.get(dmThreadsAtom)[name]!.loaded || loading.has(name) || !eventsSteady() || checkShown.putOff()) return;
  checked = { name, at: Date.now() };
  void askHeld(name);
}

async function askHeld(name: string) {
  checkAgain.asking();
  let miss: unknown;
  let here = () => true;
  const sure = await readPage<boolean | null>(
    name,
    'again',
    async (landed, me, late) => {
      here = landed;
      while (doubtful(store.get(dmThreadsAtom)[name]) && store.get(dmThreadsAtom)[name]!.loaded && eventsSteady()) {
        const { lines: held, doubt = 0 } = store.get(dmThreadsAtom)[name]!;
        const top = held[0]!.id;
        const before = Math.min(doubt, held.at(-1)!.id + 1);
        const page = (await api.dmThread(name, before)).lines.map(lineOf);
        if (!landed()) return null;
        const low = page.length < PAGE ? 0 : page[0]!.id;
        const there = new Set(page.map((l) => l.id));
        const now = store.get(dmThreadsAtom)[name];
        if (!doubtful(now)) return true;
        const gone = new Set(held.map((l) => l.id));
        for (const { id } of now!.lines) gone.delete(id);
        const fresh = late.redo(sinceRenamed(page, me)).filter((l) => l.id >= top && !gone.has(l.id));
        holdThread(name, (prev) => ({ ...prev!, lines: merge(prev!.lines, fresh), doubt: low <= top ? undefined : low }));
        for (const { id } of held) if (id >= low && id < before && !there.has(id)) hearGone(name, id);
        openPage(name);
      }
      return true;
    },
    (err) => {
      miss = err;
      return here() ? false : null;
    }
  );
  if (sure === null || (!sure && checkAgain.missed(miss))) return;
  checkAgain.stop();
}

export function append(name: string, line: DmLine, heard = 0) {
  const thread = store.get(dmThreadsAtom)[name];
  const has = heldIn(thread).some((l) => l.id === line.id);
  const counted = {
    ...(heard > (thread?.heard ?? 0) ? { heard } : {}),
    came: (thread?.came ?? 0) + (has ? 0 : 1)
  };
  if (thread?.missed && line.id > (thread.lines.at(-1)?.id ?? 0)) {
    const { missed } = thread;
    setThread(name, () => ({ ...thread, ...counted, missed: has ? missed : [...missed, { id: line.id, from: line.from }].sort((x, y) => x.id - y.id) }));
    loading.get(name)?.live.push(line);
    noteNewest(name, line);
    return;
  }
  holdThread(name, (prev) => ({ ...prev, lines: merge(prev?.lines ?? [], [line]), loaded: whole(prev), start: prev?.start ?? false, ...counted }));
}

function noteNewest(name: string, line: DmLine) {
  noteLast(name, line);
  if (line.sealed) openLast(name, line);
}

const accountNow = () => store.get(accountAtom);

const accountStays = () => {
  const account = store.get(accountAtom);
  return () => store.get(accountAtom) === account;
};

export async function sendMascot(name: string, mascot: Mascot): Promise<string | null> {
  const same = accountStays();
  const me = store.get(meAtom);
  const sending = sendKey(`mood:${name}`, [me, mascot], NO_DRAFT_KEPT_MS);
  try {
    const line = await api.mascotDm(name, mascot, sending.key, me ?? '', viewOf(name));
    sending.sent();
    if (same()) append(name, lineOf(line));
    return null;
  } catch (err) {
    sending.lost();
    return same() ? refusedBy(err) : NOT_LOADED;
  }
}

const inBox = new Map<string, SendKey>();

export function letGoDm(name: string) {
  letGo(`dm:${name}`);
  inBox.get(name)?.drop();
}

export const dmPlace = (name: string) => `dm:${name}`;
export const dmPeerOf = (place: string) => place.slice('dm:'.length);
export const dmMovedAtom = atom<{ from: string; to: string } | null>(null);
const sentHere = new Set<number>();

export function boxKey(name: string, what: unknown): SendKey {
  const sending = sendKey(dmPlace(name), what);
  inBox.set(name, sending);
  return sending;
}

export function sealedParts({ pictures, video, voice }: Attached): SealedParts {
  return { images: pictures.flatMap((p) => (p.sealed ? [p.sealed] : [])), video: video?.sealed ?? null, audio: voice?.sealed ?? null };
}

type Route = ReturnType<typeof sendRoute>;

const ROUTES: Route[] = ['plain', 'sealed', 'unsealed', 'refuse'];

const routeWhen = (on: boolean, media: boolean): Route => sendRoute(on, media, store.get(shieldMediaAtom), !plainHere(store.get(shieldStateAtom)));

const routeOf = (name: string, media: boolean): Route => routeWhen(!!store.get(dmThreadsAtom)[name]?.shield?.on, media);

function knownRoute(name: string, media: boolean): Route | null {
  const on = knownOn(name);
  if (on === null || (on && (!shieldStill() || store.get(shieldStateAtom) === 'hidden'))) return null;
  return routeWhen(on, media);
}

export function dmPress(name: string, media: boolean): Way {
  const route = knownRoute(name, media);
  return { open: route === 'plain' || route === 'unsealed', fixed: false };
}

async function learnOn(name: string, over: () => boolean): Promise<boolean> {
  while (!over()) {
    const known = knownOn(name);
    if (known !== null) return known;
    if (!reading(name) || loading.get(name)!.late) void fetchThread(name, true);
    const load = loading.get(name)!;
    const heard = await load.heard;
    if (heard === 'failed') {
      const now = knownOn(name);
      if (now !== null) return now;
      throw load.error ?? new Error(NOT_LOADED);
    }
    const thread = store.get(dmThreadsAtom)[name];
    if (heard === 'state' && viewerSure() && thread?.asked === moment()) return !!thread.shield?.on;
    await load.done;
  }
  throw new Error(NOT_LOADED);
}

async function learnRoute(name: string, media: boolean): Promise<Route> {
  let over = false;
  let stop = () => undefined as void;
  const cut = new Promise<never>((_, fail) => {
    const quit = store.sub(accountAtom, () => fail(new Error(NOT_LOADED)));
    const timer = setTimeout(() => {
      const load = loading.get(name);
      if (load) load.late = true;
      fail(new Error(NOT_LOADED));
    }, LEARN_MS);
    stop = () => {
      over = true;
      quit();
      clearTimeout(timer);
    };
  });
  const learn = async (): Promise<Route> => {
    await untilViewerSure();
    const on = await learnOn(name, () => over);
    if (!on) return routeWhen(false, media);
    if (store.get(shieldStateAtom) === 'hidden' && shieldStill()) await loadShield().catch(() => undefined);
    await untilShieldStill();
    return routeWhen(true, media);
  };
  try {
    return await Promise.race([learn(), cut]);
  } finally {
    stop();
  }
}

function holdLocked(name: string): string {
  setDmPrompt(name, store.get(shieldStateAtom) === 'off' ? 'setup' : 'unlock');
  openUnlockSheet();
  return refused(UNLOCK_FIRST);
}

type Boxed = Attached & { text: string; reply: DmLine | null };

export function dmHeldAs(name: string, who: string, box: Boxed, key: string): unknown[] | null {
  return ROUTES.map((route) => dmSign(name, who, box, route)).find((sign) => holdsKey(dmPlace(name), sign, key)) ?? null;
}

export const dmBackAs = (name: string, line: Boxed & Pick<FailedLine, 'who' | 'way'>): unknown[] => dmSign(name, line.who, line, line.way?.fixed && !line.way.open ? 'sealed' : undefined);

export function dmSign(name: string, who: string, { text, reply, ...taken }: Boxed, route = routeOf(name, anyAttached({ ...taken, voice: taken.voice ?? null }))): unknown[] {
  return [firstName(who), route, trimBlankLines(text), idsOf(taken.pictures), reply?.id ?? null, taken.video?.video?.id ?? null, taken.voice?.audio?.id ?? null, sealedParts(taken)];
}

export function lastDmId(name: string): string | null {
  const thread = store.get(dmThreadsAtom)[name];
  return thread?.loaded ? String(heldIn(thread).at(-1)?.id ?? 0) : null;
}

function saidIn(lines: DmLine[], line: FailedLine): boolean {
  const { after } = line;
  if (!after) return false;
  const sent = { ...line, text: trimBlankLines(line.text) };
  const posted = lines.find((said) => !said.sealed && said.from === line.who && !sentHere.has(said.id) && said.id > Number(after) && saidAs(sent, said));
  if (posted) sentHere.add(posted.id);
  return posted !== undefined;
}

export const dmArrived = (name: string, line: FailedLine): boolean => saidIn(store.get(dmThreadsAtom)[name]?.lines ?? [], line);

export async function sendDm(
  name: string,
  raw: string,
  images: string[] = [],
  reply: number | null = null,
  video: string | null = null,
  audio: string | null = null,
  parts: SealedParts | null = null,
  keyFor: (what: unknown) => SendKey = (what) => boxKey(name, what),
  pressed?: Way,
  press = nextTurn()
): Promise<string | null> {
  const text = trimBlankLines(raw);
  const me = store.get(meAtom);
  const signer = me && firstName(me);
  const account = store.get(accountAtom);
  const plainMedia = images.length > 0 || !!video || !!audio;
  const sealedMedia = !!parts && (parts.images.length > 0 || !!parts.video || !!parts.audio);
  if (!text && !plainMedia && !sealedMedia) return 'nothing to say';
  const media = plainMedia || sealedMedia;
  const way = pressed ?? dmPress(name, media);
  const held = (as: Route, words: () => string): string => {
    keyFor([signer, as, text, images, reply, video, audio, parts]).lost();
    return words();
  };
  let route = knownRoute(name, media);
  const known = route !== null;
  if (!route) {
    try {
      route = await learnRoute(name, media);
    } catch (err) {
      return store.get(accountAtom) === account ? held(routeOf(name, media), () => refusedBy(err)) : NOT_LOADED;
    }
    if (store.get(accountAtom) !== account) return NOT_LOADED;
  }
  if (route === 'unsealed' && !(known && way.open)) {
    const as = way.fixed && way.open ? route : 'sealed';
    Object.assign(way, { open: false, fixed: true });
    return held(as, () => holdLocked(name));
  }
  if (route === 'refuse') return refused(NO_MEDIA);
  if (route === 'sealed' ? plainMedia : sealedMedia) return refused(RESEND);
  if (!way.fixed) Object.assign(way, { open: route !== 'sealed', fixed: true });
  const sending = keyFor([signer, route, text, images, reply, video, audio, parts]);
  const as = store.get(meAtom) ?? '';
  if (route === 'sealed') {
    const failed = await sendSealed(name, text, reply, parts, sending.key, as, press);
    if (failed) sending.lost();
    else sending.sent();
    return failed;
  }
  try {
    const line = await api.sendDm(name, encodeEmotes(text), images, reply, video, audio, route === 'unsealed', sending.key, as, viewOf(name));
    sending.sent();
    sentHere.add(line.id);
    if (store.get(accountAtom) === account) append(name, { ...lineOf(line), from: store.get(meAtom) ?? line.from });
    return null;
  } catch (err) {
    sending.lost();
    if (store.get(accountAtom) !== account) return NOT_LOADED;
    const error = refusedBy(err);
    if (err instanceof ApiError && err.status === 409 && store.get(shieldDmsAtom) && viewerSure()) void fetchThread(name);
    return error;
  }
}

function refusedBy(err: unknown): string {
  loginRefused(err);
  return refused(messageOf(err));
}

function refused(error: string): string {
  showDmNotice(error);
  return error;
}

async function sendSealed(name: string, text: string, reply: number | null, parts: SealedParts | null, key: string, as: string, press: number): Promise<string | null> {
  try {
    return await (await sealer()).sendSealed(name, text, reply, parts, key, as, press);
  } catch (err) {
    return refused(messageOf(err));
  }
}

export async function toggleShield(name: string, on: boolean): Promise<'ok' | 'nudge' | 'failed'> {
  const press = nextTurn();
  try {
    return await (await sealer()).toggleShield(name, on, press);
  } catch (err) {
    refused(messageOf(err));
    return 'failed';
  }
}

export const turnOffChatShield = onePerKey(accountNow, async (name: string): Promise<string | null> => {
  try {
    return await (await sealer()).shieldOff(name);
  } catch (err) {
    return messageOf(err);
  }
});

export const shieldScreenAtom = atom<string | null>(null);
let screenAfterUnlock: string | null = null;

export function openShieldScreen(name: string) {
  store.set(shieldScreenAtom, name);
}

export function closeShieldScreen() {
  store.set(shieldScreenAtom, null);
}

export function openShieldScreenAfterUnlock(name: string) {
  screenAfterUnlock = name;
}

store.sub(unlockSheetAtom, () => {
  if (!store.get(unlockSheetAtom) && store.get(shieldStateAtom) !== 'ready') screenAfterUnlock = null;
});

store.sub(shieldStateAtom, () => {
  if (store.get(shieldStateAtom) !== 'ready' || !screenAfterUnlock) return;
  openShieldScreen(screenAfterUnlock);
  screenAfterUnlock = null;
});

function shieldAnswer(name: string, err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 409) return false;
  const data = err.data as { pending?: DmShieldPending | null; shield?: DmShield } | null;
  if (data?.pending) patchShield(name, { pending: data.pending });
  else if (data?.shield) patchShield(name, { on: data.shield.on, by: data.shield.by, at: data.shield.at });
  else return false;
  return true;
}

export const askShield = onePerKey(accountNow, async (name: string): Promise<boolean> => {
  const same = accountStays();
  try {
    const answer = await api.askDmShield(name);
    if (same()) patchShield(name, { pending: answer.pending });
    return true;
  } catch (err) {
    if (!same()) return false;
    if (!shieldAnswer(name, err)) refused(messageOf(err));
    return false;
  }
});

export const dropShieldAsk = onePerKey(accountNow, async (name: string, how: 'cancel' | 'decline'): Promise<boolean> => {
  const same = accountStays();
  try {
    await (how === 'cancel' ? api.cancelDmShield(name) : api.declineDmShield(name));
    if (same()) patchShield(name, { pending: null });
    return true;
  } catch (err) {
    if (!same()) return false;
    refused(messageOf(err));
    if (err instanceof ApiError && err.status === 404) patchShield(name, { pending: null });
    return false;
  }
});

export const acceptShield = onePerKey(accountNow, async (name: string): Promise<boolean> => {
  const me = store.get(meAtom);
  const same = accountStays();
  const press = nextTurn();
  const done = await sealer()
    .then((s) => same() && s.acceptShield(name, press))
    .catch((err: unknown) => {
      if (same()) refused(messageOf(err));
      return false;
    });
  if (!done && store.get(meAtom) === me) void fetchThread(name);
  return done;
});

function shieldAskOn(frame: ShieldReqFrame) {
  const me = store.get(meAtom);
  if (!me || (frame.from !== me && frame.to !== me)) return;
  const peer = frame.from === me ? frame.to : frame.from;
  if (!store.get(dmThreadsAtom)[peer]?.shield?.optin) return;
  patchShield(peer, { pending: pendingFromFrame(frame) });
  if (frame.state === 'on') void fetchThread(peer);
}

export async function nudgeShield(name: string): Promise<boolean> {
  const same = accountStays();
  try {
    const line = await api.nudgeDmShield(name, store.get(meAtom) ?? '', viewOf(name));
    if (line && same()) append(name, lineOf(line));
    return true;
  } catch (err) {
    if (same()) refusedBy(err);
    return false;
  }
}

export async function verifyPeer(name: string, sure: boolean, them: ShieldKey): Promise<void> {
  const same = accountStays();
  const { verifyPeer: verify } = await sealer();
  if (same()) await verify(name, sure, them);
}

export function seenKeysChanged(name: string) {
  patchThread(name, { keysChanged: false });
  void sealer()
    .then((s) => s.sawKeys(name))
    .catch(() => undefined);
}

function checkPeerKey(name: string, them: ShieldKey | null): Promise<void> {
  if (!them) return Promise.resolve();
  return sealer()
    .then((s) => s.checkPeerKey(name, them))
    .catch(() => undefined);
}

function openLast(name: string, line: DmLine) {
  void sealer()
    .then((s) => s.openLast(name, line))
    .catch(() => undefined);
}

function openThread(name: string) {
  if (!(store.get(dmThreadsAtom)[name]?.lines ?? []).some((l) => l.sealed && (l.lock === 'pending' || l.lock === 'locked' || l.reply?.waiting))) return;
  void sealer()
    .then((s) => s.openThread(name))
    .catch(() => undefined);
}

function dropGone(name: string, only?: number) {
  if (store.get(shieldStateAtom) !== 'ready' || !store.get(shieldDmsAtom)) return;
  void sealer()
    .then((s) => s.goneLines(name, only))
    .then((ids) => ids.forEach((id) => hearGone(name, id)))
    .catch(() => undefined);
}

function openPage(name: string) {
  openThread(name);
  dropGone(name);
}

store.sub(shieldStateAtom, () => {
  if (store.get(shieldStateAtom) !== 'ready') return;
  for (const name of Object.keys(store.get(dmThreadsAtom))) openPage(name);
  for (const d of store.get(dmsAtom)) if (d.last?.sealed && d.last.lock !== 'ok') openLast(d.name, d.last);
  openHits();
});

const openNow = (line: DmLine): DmLine => (store.get(shieldStateAtom) === 'ready' ? line : lockedLine(line));

function openHits() {
  if (!store.get(dmResultsAtom)?.lines.some((l) => l.lock === 'locked')) return;
  void sealer()
    .then((s) => s.openHits())
    .catch(() => undefined);
}

store.sub(shieldLocksAtom, () => {
  for (const load of loading.values()) load.live = lockedLines(load.live);
  store.set(dmThreadsAtom, Object.fromEntries(Object.entries(store.get(dmThreadsAtom)).map(([name, t]) => [name, { ...t, lines: lockedLines(t.lines) }])));
  store.set(
    dmsAtom,
    store.get(dmsAtom).map((d) => (d.last ? { ...d, last: lockedLine(d.last) } : d))
  );
  const results = store.get(dmResultsAtom);
  if (results) store.set(dmResultsAtom, { ...results, lines: lockedLines(results.lines) });
});

const dmAttachments = new Map<string, Attachments>();

function sealingFor(name: string): Sealing | null | Promise<Sealing | null> {
  const known = knownRoute(name, true);
  if (known) return sealingBy(name, known);
  return learnRoute(name, true).then((route) => sealingBy(name, route));
}

function sealingBy(name: string, route: Route): Sealing | null {
  if (route === 'plain') return null;
  if (route !== 'sealed') throw new Error(store.get(shieldMediaAtom) ? UNLOCK_FIRST : NO_MEDIA);
  return {
    picture: (file, onProgress, stop) => mediaMod().then((m) => m.sealPicture(file, `dm:${name}`, onProgress, stop)),
    video: (file, onProgress, gone, stop) => mediaMod().then((m) => m.sealVideo(file, `dm:${name}`, onProgress, gone, stop)),
    voice: (blob, durationMs, peaks, onProgress, stop) => mediaMod().then((m) => m.sealVoice(blob, durationMs, peaks, `dm:${name}`, onProgress, stop))
  };
}

export const dmAttachPeers = () => [...dmAttachments.keys()];

export function dmAttach(name: string): Attachments {
  let attach = dmAttachments.get(name);
  if (!attach) {
    const made: Attachments = new Attachments(() => 'dm', showDmNotice, () => sealingFor([...dmAttachments].find(([, one]) => one === made)?.[0] ?? name));
    attach = made;
    dmAttachments.set(name, attach);
  }
  return attach;
}

export function moveDmAttach(from: string, to: string) {
  const attach = dmAttachments.get(from);
  if (!attach?.any()) return;
  dmAttachments.delete(from);
  dmAttachments.set(to, attach);
}

export function markRead(name: string) {
  if (!shown) {
    readOwed = store.get(accountAtom);
    return;
  }
  const thread = store.get(dmThreadsAtom)[name];
  if (!thread || !whole(thread) || (find(name)?.unread === 0 && !drawn(name))) return;
  if (drawn(name) && !viewingDm(name)) readOnceUncovered();
  else readUpTo(name, thread.heard);
}

function readUpTo(name: string, id: number | undefined, mark = readTurns.mark) {
  const dm = find(name);
  if (!dm || !id) return;
  if (viewingDm(name) || knowsAfter(name, id)) setUnread(name, Math.min(dm.unread, theirsAfter(name, id).length));
  const read = { id, asks: Infinity };
  reads.set(name, read);
  mark(name, read);
}

function sendRead(name: string, read: Read): Promise<void> {
  readGoing = read;
  readLost = null;
  readAgain.asking();
  return api.readDm(name, read.id).then(
    () => {
      read.asks = listAsks;
      if (readGoing === read) stopReadAgain();
      if (reads.get(name) === read && !viewingDm(name) && !knowsAfter(name, read.id)) listSoon.unsure(name);
    },
    (err: unknown) => {
      readTurns.hold(name, refusedForMs(err));
      const newest = reads.get(name) === read;
      if (newest) reads.delete(name);
      if (newest && (!onScreen(name) || readGoing !== read)) newAgain(name);
      if (readGoing !== read) return;
      if (newest && onScreen(name) && readAgain.missed(err)) readLost = name;
      else stopReadAgain();
    }
  );
}

export async function searchDm(name: string, raw: string): Promise<void> {
  const q = raw.trim();
  if (!q) return;
  const ask = ++asks;
  const me = store.get(meAtom);
  const account = store.get(accountAtom);
  const stale = () => ask !== asks || store.get(accountAtom) !== account;
  const late = lateDms.open();
  try {
    const [server, local] = await Promise.all([api.searchDm(name, q).then((r) => r.lines.map(lineOf)), searchHere(name, q)]);
    if (stale()) return;
    const byId = new Map<number, DmLine>();
    for (const line of [...server, ...local]) byId.set(line.id, line);
    const lines = sinceRenamed(late.redo([...byId.values()].sort((a, b) => b.id - a.id)), me).map(openNow);
    store.set(dmResultsAtom, { name, query: q, lines });
  } catch (err) {
    if (stale()) return;
    store.set(dmResultsAtom, null);
    showDmNotice(messageOf(err));
  } finally {
    late.close();
  }
}

async function searchHere(name: string, q: string): Promise<DmLine[]> {
  if (store.get(shieldStateAtom) !== 'ready' || !store.get(shieldDmsAtom)) return [];
  return sealer()
    .then((s) => s.searchHere(name, q))
    .catch(() => []);
}

export function clearDmResults() {
  asks++;
  store.set(dmResultsAtom, null);
}

export async function openDmLine(name: string, id: number): Promise<boolean | null> {
  const before = leaves;
  const thread = () => store.get(dmThreadsAtom)[name];
  const held = () => !!thread()?.lines.some((l) => l.id === id);
  while (!held() && leaves === before && reading(name)) await new Promise((done) => setTimeout(done, 100));
  if (leaves !== before) return null;
  if (!held()) {
    if (!thread()?.loaded) return false;
    const found = await openAround(name, id);
    if (leaves !== before) return null;
    if (!found) return found;
  }
  store.set(dmJumpAtom, { name, id, n: ++jumps });
  return true;
}

function openAround(name: string, id: number): Promise<boolean | null> {
  return readPage<boolean | null>(
    name,
    'older',
    async (landed, me, late, load) => {
      const older = (await api.dmThread(name, id + 1)).lines.map(lineOf);
      if (!landed()) return null;
      if (older.at(-1)?.id !== id) {
        dropGone(name, id);
        return false;
      }
      const newer = (await api.dmThreadAfter(name, id)).lines.map(lineOf);
      if (!landed()) return null;
      const prev = store.get(dmThreadsAtom)[name];
      if (!prev) return null;
      const joined = reachedNewest(prev, newer);
      const page = [...older, ...newer];
      const lines = late.redo(sinceRenamed(merge(page, joined ? liveAfter(load, page) : []), me));
      if (!lines.some((l) => l.id === id)) return false;
      const [read, end] = [reads.get(name)?.id ?? 0, lines.at(-1)!.id];
      const last = newestLine(prev);
      if (!joined && last) noteLast(name, last);
      const missed = heldIn(prev).filter((l) => l.id > end && l.id > read);
      setThread(name, () => ({ ...prev, lines, start: older.length < PAGE, doubt: undefined, missed: joined ? undefined : missed.map((l) => ({ id: l.id, from: l.from })) }));
      openPage(name);
      return true;
    },
    () => null
  );
}

export async function reactDm(name: string, line: DmLine, emoji: string): Promise<void> {
  const same = accountStays();
  const me = store.get(meAtom);
  const on = !(line.reactions ?? []).some((r) => r.emoji === emoji && reacted(r, me));
  try {
    const answer = await api.reactDm(name, line.id, emoji, on, me ?? '');
    const reactions = reactionsOf(answer.reactions);
    if (same()) touchLine(name, line.id, () => reactions);
  } catch (err) {
    if (same()) refusedBy(err);
  }
}

export function patchLine(name: string, id: number, next: (line: DmLine) => DmLine) {
  const thread = store.get(dmThreadsAtom)[name];
  if (thread?.lines.some((l) => l.id === id)) setThread(name, () => ({ ...thread, lines: thread.lines.map((l) => (l.id === id ? next(l) : l)) }));
  const results = store.get(dmResultsAtom);
  if (results?.name === name && results.lines.some((l) => l.id === id)) store.set(dmResultsAtom, { ...results, lines: results.lines.map((l) => (l.id === id ? next(l) : l)) });
}

function hearLine(name: string, id: number, next: (line: DmLine) => DmLine) {
  lateDms.hear((lines) => lines.map((l) => (l.id === id ? next(l) : l)));
  patchLine(name, id, next);
}

function touchLine(name: string, id: number, next: (now: Reaction[] | undefined) => Reaction[]) {
  patchLine(name, id, (l) => ({ ...l, reactions: next(l.reactions) }));
}

function setDmEmbed(peer: string, id: number, embed: LinkEmbed | null) {
  hearLine(peer, id, (l) => ({ ...l, embed, ...(l.sealed ? { embedHidden: embed === null } : {}) }));
}

function embeddedOn(frame: { id: number; from: string; to: string; embed?: unknown }) {
  const me = store.get(meAtom);
  if (!me || (frame.from !== me && frame.to !== me)) return;
  setDmEmbed(frame.from === me ? frame.to : frame.from, frame.id, linkEmbedOf(frame.embed));
}

export function hideDmEmbed(peer: string, line: DmLine) {
  const same = accountStays();
  const was = line.embed ?? null;
  setDmEmbed(peer, line.id, null);
  api.hideDmEmbed(peer, line.id).catch((err: unknown) => {
    if (!same()) return;
    if (openNow(line) === line) setDmEmbed(peer, line.id, was);
    else hearLine(peer, line.id, (l) => ({ ...l, embedHidden: false }));
    showDmNotice(messageOf(err));
  });
}

function goneFrom(lines: DmLine[], id: number): DmLine[] {
  return lines.filter((l) => l.id !== id).map((l) => (l.reply?.id === id && !l.reply.gone ? { ...l, reply: { id, gone: true } } : l));
}

function unreadHolds(name: string, id: number): boolean {
  const dm = find(name);
  if (!dm || dm.unread === 0) return false;
  const theirs = theirsAfter(name, 0);
  if (theirs.some((l) => l.id === id)) return theirs.slice(-dm.unread).some((l) => l.id === id);
  if (id <= (reads.get(name)?.id ?? 0) || dm.unread <= theirsAfter(name, id).length) return false;
  if (dm.last?.id === id && knowsAfter(name, id)) return dm.last.from === name;
  if (!knowsAfter(name, id - 1)) listSoon.unsure(name);
  return false;
}

function hearGone(name: string, id: number) {
  lateDms.hear((lines) => goneFrom(lines, id));
  dropDmLine(name, id);
}

function markDeleted(ids: Iterable<number>) {
  store.set(dmDeletedAtom, new Set([...store.get(dmDeletedAtom), ...ids]));
}

function dropDmLine(name: string, id: number) {
  markDeleted([id]);
  const thread = store.get(dmThreadsAtom)[name];
  if (store.get(shieldDmsAtom))
    void sealer()
      .then((s) => s.forgetLine(name, id))
      .catch(() => undefined);
  const lines = thread ? goneFrom(thread.lines, id) : [];
  if (thread) putThread(name, { ...thread, lines, ...(thread.missed ? { missed: thread.missed.filter((l) => l.id !== id) } : {}) });
  const results = store.get(dmResultsAtom);
  if (results?.name === name) store.set(dmResultsAtom, { ...results, lines: goneFrom(results.lines, id) });
  const dm = find(name);
  if (dm?.last?.id === id) {
    const last = thread?.missed ? undefined : lines.at(-1);
    store.set(
      dmsAtom,
      store.get(dmsAtom).map((d) => (d.name === name ? { ...d, last } : d))
    );
    if (!last) void loadDms();
  }
}

export async function deleteDm(name: string, line: DmLine): Promise<void> {
  const same = accountStays();
  const thread = store.get(dmThreadsAtom)[name];
  const results = store.get(dmResultsAtom);
  const last = find(name)?.last;
  dropDmLine(name, line.id);
  try {
    await api.deleteDm(name, line.id);
  } catch (err) {
    if (!same()) return;
    store.set(dmDeletedAtom, new Set([...store.get(dmDeletedAtom)].filter((id) => id !== line.id)));
    if (thread && store.get(dmThreadsAtom)[name]) {
      const now = store.get(dmThreadsAtom)[name]!;
      const was = new Map(thread.lines.map((l) => [l.id, l]));
      const [prior, next] = [thread.lines.findLast((l) => l.id < line.id), thread.lines.find((l) => l.id > line.id)];
      const [first, end] = [now.lines[0]?.id ?? 0, now.lines.at(-1)?.id ?? 0];
      const shown = thread.lines.some((l) => l.id === line.id);
      const above = line.id < first && (shown && next ? first > next.id : !now.start);
      const below = !!now.missed && line.id > end && (!shown || end < (prior?.id ?? 0) || now.missed.some((l) => l.id < line.id));
      const apart = above || below || (!now.loaded && now.lines.length === 0);
      const back = [...now.lines.filter((l) => l.id !== line.id).map((l) => was.get(l.id) ?? l), ...(apart ? [] : [line])].map(openNow).sort((x, y) => x.id - y.id);
      const missed = below ? [...now.missed!.filter((l) => l.id !== line.id), { id: line.id, from: line.from }].sort((x, y) => x.id - y.id) : now.missed;
      setThread(name, () => ({ ...now, lines: back, missed, start: now.start && !above }));
    }
    if (results && store.get(dmResultsAtom)?.name === name) store.set(dmResultsAtom, { ...results, lines: results.lines.map(openNow) });
    if (last?.id === line.id)
      store.set(
        dmsAtom,
        store.get(dmsAtom).map((d) => (d.name === name ? { ...d, last: openNow(last) } : d))
      );
    showDmNotice(`not deleted: ${messageOf(err)}`);
  }
}

function dropDmLines(name: string, ids: ReadonlySet<number>) {
  if (ids.size === 0) return;
  markDeleted(ids);
  lateDms.hear((lines) => withoutLines(lines, ids));
  const thread = store.get(dmThreadsAtom)[name];
  const lines = thread ? withoutLines(thread.lines, ids) : [];
  if (thread) putThread(name, { ...thread, lines, ...(thread.missed ? { missed: thread.missed.filter((l) => !ids.has(l.id)) } : {}) });
  const results = store.get(dmResultsAtom);
  if (results?.name === name) store.set(dmResultsAtom, { ...results, lines: withoutLines(results.lines, ids) });
  const dm = find(name);
  if (dm?.last && ids.has(dm.last.id)) {
    const last = thread?.missed ? undefined : lines.at(-1);
    store.set(
      dmsAtom,
      store.get(dmsAtom).map((d) => (d.name === name ? { ...d, last } : d))
    );
    if (!last) void loadDms();
  }
}

export const deleteMyPlaintext = onePerKey(accountNow, async (name: string): Promise<boolean> => {
  const same = accountStays();
  try {
    await api.deleteDmPlaintext(name);
  } catch (err) {
    if (same()) showDmNotice(`not deleted: ${messageOf(err)}`);
    return false;
  }
  if (!same()) return true;
  const me = store.get(meAtom);
  const thread = store.get(dmThreadsAtom)[name];
  if (me && thread) dropDmLines(name, new Set(thread.lines.filter((l) => isMyPlaintext(l, me)).map((l) => l.id)));
  return true;
});

function countAgain(peer: string, ids: number[]) {
  const read = reads.get(peer)?.id ?? 0;
  if (listAsked?.busy && ids.some((id) => id > read)) listSoon.unsure(peer);
}

function unsaidManyOn(frame: { ids: number[]; from: string; to: string }) {
  const me = store.get(meAtom);
  if (!me || (frame.from !== me && frame.to !== me)) return;
  const peer = frame.from === me ? frame.to : frame.from;
  if (frame.from === peer) {
    const held = frame.ids.filter((id) => unreadHolds(peer, id)).length;
    const dm = find(peer);
    if (dm && held > 0) setUnread(peer, Math.max(0, dm.unread - held));
    countAgain(peer, frame.ids);
  }
  dropDmLines(peer, new Set(frame.ids));
}

function unsaidOn(frame: { id: number; from: string; to: string }) {
  const me = store.get(meAtom);
  if (!me || (frame.from !== me && frame.to !== me)) return;
  const peer = frame.from === me ? frame.to : frame.from;
  if (frame.from === peer) {
    const dm = find(peer);
    if (dm && unreadHolds(peer, frame.id)) setUnread(peer, dm.unread - 1);
    countAgain(peer, [frame.id]);
  }
  hearGone(peer, frame.id);
}

export function showDmNotice(text: string, retry?: () => void) {
  const words = clampWords(wordsOf(text));
  if (!words) return;
  store.set(dmNoticeAtom, { words, at: Date.now(), ...(retry ? { retry } : {}) });
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => store.set(dmNoticeAtom, null), NOTICE_MS);
}

export function retryDmNotice(retry: () => void, since: number) {
  const notice = store.get(dmNoticeAtom);
  if (notice && notice.at >= since) store.set(dmNoticeAtom, { ...notice, retry });
}

export function clearDmNotice() {
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = null;
  if (store.get(dmNoticeAtom)) store.set(dmNoticeAtom, null);
}

const promptTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function setDmPrompt(name: string, kind: DmPrompt) {
  store.set(dmPromptAtom, { ...store.get(dmPromptAtom), [name]: kind });
  const was = promptTimers.get(name);
  if (was) clearTimeout(was);
  promptTimers.set(
    name,
    setTimeout(() => clearDmPrompt(name), PROMPT_MS)
  );
}

export function clearDmPrompt(name?: string) {
  const prompts = store.get(dmPromptAtom);
  const names = name === undefined ? Object.keys(prompts) : [name];
  for (const n of names) {
    const was = promptTimers.get(n);
    if (was) clearTimeout(was);
    promptTimers.delete(n);
  }
  if (!names.some((n) => n in prompts)) return;
  const next = { ...prompts };
  for (const n of names) delete next[n];
  store.set(dmPromptAtom, next);
}

store.sub(dmActiveAtom, () => {
  clearDmPrompt();
  clearDmNotice();
});

function retarget(fromId: string, peer: string) {
  const dms = store.get(dmsAtom);
  const prior = dms.find((d) => d.id === fromId && d.name !== peer);
  if (!prior) return;
  const old = prior.name;
  store.set(dmMovedAtom, { from: old, to: peer });
  moveFailed(dmPlace(old), dmPlace(peer));
  const threads = store.get(dmThreadsAtom);
  const moved = threads[old];
  if (moved) {
    const next = { ...threads };
    delete next[old];
    const there = next[peer];
    const away = !!there && (!!there.missed || !!moved.missed);
    const loaded = !away && (whole(there) || whole(moved));
    const lines = away ? [] : merge(there?.lines ?? [], moved.lines);
    next[peer] = there
      ? { ...moved, ...there, lines, missed: undefined, loaded, seam: loaded || away ? undefined : (there.seam ?? moved.seam), cut: Math.max(cutBy(there, { lines }), cutBy(moved, { lines })), doubt: away ? undefined : Math.max(there.doubt ?? 0, moved.doubt ?? 0) || undefined, start: !away && there.start && moved.start, drawn: !away && (there.drawn || moved.drawn) }
      : moved;
    store.set(dmThreadsAtom, next);
  }
  store.set(
    dmsAtom,
    dms.flatMap((d) => {
      if (d === prior) return [{ ...prior, name: peer }];
      if (d.name === peer || d.name === old) return [];
      return [d];
    })
  );
  if (store.get(dmActiveAtom) === old) {
    store.set(dmActiveAtom, peer);
    void loadThread(peer);
  }
  const results = store.get(dmResultsAtom);
  if (results?.name === old) store.set(dmResultsAtom, { ...results, name: peer });
}

function arrived(frame: {
  id: number;
  from: string;
  to: string;
  text: string;
  at: number;
  from_id?: string;
  images?: string[];
  sizes?: unknown;
  video?: ChatVideo;
  audio?: ChatAudio;
  mentions?: string[];
  call?: unknown;
  kind?: unknown;
  mascot?: unknown;
  sealed?: unknown;
  notice?: unknown;
}) {
  const me = store.get(meAtom);
  if (!me || (frame.from !== me && frame.to !== me)) return;
  const peer = frame.from === me ? frame.to : frame.from;
  if (frame.from_id) retarget(frame.from_id, peer);
  if (!find(peer)) {
    upsert(personFor(peer));
    void loadDms();
  }
  const line = lineOf(frame);
  const newest = find(peer)?.last?.id ?? 0;
  append(peer, line, line.id);
  if (line.notice === 'shield_on' || line.notice === 'shield_off') patchShield(peer, { on: line.notice === 'shield_on', by: line.from, at: line.at });
  if (line.sealed) openThread(peer);
  if (frame.from === me) return;
  if (viewingDm(peer)) markRead(peer);
  else {
    const dm = find(peer);
    if (dm && line.id > Math.max(newest, reads.get(peer)?.id ?? 0)) setUnread(peer, dm.unread + 1);
    if (drawn(peer)) markRead(peer);
  }
}

const theirsAfter = (name: string, id: number): Missed[] => heldIn(store.get(dmThreadsAtom)[name]).filter((l) => l.from === name && l.id > id);

function knowsAfter(name: string, id: number): boolean {
  const thread = store.get(dmThreadsAtom)[name];
  if (id >= Math.max(find(name)?.last?.id ?? 0, thread?.cut ?? 0)) return true;
  return !!thread && !thread.missed && whole(thread) && (thread.start || (thread.lines[0]?.id ?? Infinity) <= id);
}

export function newestFrom(name: string): number {
  const last = find(name)?.last;
  return Math.max(last?.from === name ? last.id : 0, theirsAfter(name, 0).at(-1)?.id ?? 0);
}

export function readsAll(name: string, id: number): boolean | null {
  if (newestFrom(name) > id) return false;
  return find(name) && knowsAfter(name, id) ? true : null;
}

function readElsewhere(frame: { name: string; peer: string; id: number }) {
  if (frame.name !== store.get(meAtom)) return;
  readTurns.heard(frame.peer, (first) => frame.id >= first.id);
  const upTo = reads.get(frame.peer)?.id ?? 0;
  if (frame.id < upTo) return;
  reads.set(frame.peer, { id: frame.id, asks: listAsks });
  const dm = find(frame.peer);
  const left = theirsAfter(frame.peer, frame.id).length;
  const sure = !!dm && knowsAfter(frame.peer, frame.id);
  if (sure) setUnread(frame.peer, left);
  const crossed = !!listAsked?.busy && (!dm || left > 0 || frame.id < (dm.last?.id ?? 0));
  if (crossed || (dm && !sure)) listSoon.unsure(frame.peer);
  else listSoon.sure(frame.peer);
}

function reactedOn(frame: { id: number; from: string; to: string; emoji: string; on: boolean }) {
  const me = store.get(meAtom);
  if (!me || (frame.from !== me && frame.to !== me)) return;
  const peer = frame.from === me ? frame.to : frame.from;
  lateDms.hear((lines) => lines.map((l) => (l.id === frame.id ? { ...l, reactions: redoReaction(l.reactions, frame.emoji, frame.from, frame.on, me) } : l)));
  touchLine(peer, frame.id, (now) => applyReaction(now, frame.emoji, frame.from, frame.on, me));
}

function keysMoved(frame: { name: string; user_id: string; kid: string | null }) {
  const me = store.get(meAtom);
  if (!me) return;
  if (frame.name === me) {
    void loadShield();
    return;
  }
  const thread = store.get(dmThreadsAtom)[frame.name];
  if (!thread) return;
  const same = accountStays();
  const mine = thread.keys?.me ?? null;
  if (!frame.kid) {
    patchThread(frame.name, { keys: { me: mine, them: null } });
    return;
  }
  if (thread.keys?.them?.kid === frame.kid) return;
  api
    .shieldKeysOf(frame.name)
    .then((them) => {
      if (!same()) return;
      patchThread(frame.name, { keys: { me: mine, them } });
      return checkPeerKey(frame.name, them);
    })
    .catch(() => {
      if (same()) patchThread(frame.name, { keys: { me: mine, them: null } });
    });
}

function askSinceLink() {
  if (listAsked?.busy) listAsked.again = true;
  else askListAgain(listAsked);
  askThreadsAgain(true);
}

let linkWasOpen = false;
onEvents((event) => {
  if (event.type === 'dm') arrived(event);
  else if (event.type === 'me') {
    if (!event.name || event.name !== store.get(meAtom) || !linkTookOver()) return;
    links++;
    askSinceLink();
  } else if (event.type === 'shield_keys') keysMoved(event);
  else if (event.type === 'dm_shield_req') shieldAskOn(event);
  else if (event.type === 'dm_react') reactedOn(event);
  else if (event.type === 'dm_embed') embeddedOn(event);
  else if (event.type === 'dm_delete') unsaidOn(event);
  else if (event.type === 'dm_delete_many') unsaidManyOn(event);
  else if (event.type === 'dm_read') readElsewhere(event);
  else if (event.type === 'link') {
    if (event.phase !== 'open') return;
    const first = !linkWasOpen;
    linkWasOpen = true;
    links++;
    if (!store.get(meAtom)) return;
    if (first) return askSinceLink();
    void loadDms();
    askThreadsAgain();
  }
});
