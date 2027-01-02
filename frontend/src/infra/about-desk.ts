import { atom } from 'jotai';

import { type AboutBlock, type AboutPage, colsOf, gridded, wireBlock } from '@/infra/about-blocks';
import { dayNow, hear, isAfter, type Order, orderNow, orderOf, rightNow, serverTime, type Span, type When, type Written } from '@/infra/about-clock';
import { refusedFor, whyRefused } from '@/infra/about-finish';
import { askDraft, askPage, dropDraft, heldDraft, holdDraft, holdLive } from '@/infra/about-held';
import { pushed, stepped } from '@/infra/about-presets';
import { anyKept, dropCopies, dropKept, dropSeen, hashed, keepLost, type KeptCopy, type KeptEdit, keptOf, lastMarks, lyingBeside, type MadeOn, marksOf, mostOf, nextNth, notePick, notePress, noteSavedPast, noteSent, noteTold, noteUnsure, type Pressed, readKept, savedAfter, savedPast, type Seen, sentBefore, sentFrom, type Source, stampOf, unprint, writeKept } from '@/infra/about-kept';
import { api, ApiError, type DraftTurn, TIMED_OUT } from '@/infra/api';
import { type AskAgain, askAgain } from '@/infra/ask-again';
import { idOfThisLogin, mayRecover, meAtom, myIdAtom, onAccountLeft, onLeaving, refreshMeInfo, viewerSure, whoIsLoggedIn } from '@/infra/atoms/auth-atoms';
import { onEvents } from '@/infra/events';
import { lastLogin } from '@/infra/login-mark';
import { onPhone } from '@/infra/mobile';
import { pageOf } from '@/infra/own-reads';
import { isWriterChanged } from '@/infra/page-account';
import { store } from '@/infra/store';

export type Unsent = { name: string; why: string; owner?: string; nth?: number };
export const unsentAtom = atom<Unsent | null>(null);

export type Snap = { blocks: AboutBlock[]; cols: number };
export type FilePart = Pick<AboutBlock, 'file' | 'video'>;
export type DeskPress = { phone: boolean; published: boolean };

export type DeskWatch = { changed: () => void; saved: () => void; place: (id: string, part: FilePart) => void; stopped: (why: string) => void; landed?: (page: AboutPage) => void; letGo?: (typed: boolean) => void; replaced?: () => void; writing?: () => boolean; unfinished?: (press: Unfinished) => void; closed?: (live: AboutPage | null, left: boolean) => void; busy?: () => boolean };
export type Unfinished = { login: string; moved: boolean };
export type Carry = <T>(send: (seen: () => void) => Promise<T>) => Promise<T>;
type Carried = { from: Edited; desk: AboutDesk; id: string; was: number | undefined; seen: number; failed: boolean; dropped: boolean; ended: boolean; part: FilePart | null; quit: () => void; done: Promise<void> };
type OnPress = Snap & { nth: number; runs: Carried[]; saved: boolean; over: boolean };
type Found = 'same' | 'ours' | 'newer' | 'unsure';
type Tries = { name: string; id: string | null; nth: number; key: string; n: number; sent: string[]; prints: string[] };
type Other = Written & { version: string };
type Reset = { version: string | null; blocks: AboutBlock[] };
type Doubt = { stamp: string; over: string[]; print: string };
type DraftRead = { draft: AboutPage; written: Written | null };
type Typed = When & { typed?: Span | null };
type Edited = Typed & { nth: number };

export const SAVE_WAIT_MS = 700;
const KEEPALIVE_MAX = 60_000;
const SAVE_GIVE_UP_MS = 15_000;
const SLOWEST_BYTES_PER_MS = 25;
const SENT_MAX = 50;
const PRINTS_MAX = 4000;
const EARLIER_MAX = 20;
const HISTORY = 50;
const LINE_WAIT_MS = 4000;
const ID_WAIT_MS = 2000;
const KEPT_ID_WAIT_MS = 15_000;
export const QUIET_MS = 30_000;
const LOOK_MS = 1000;
const LAND_TRIES = 5;
const LAST_TRIES = 5;
const FIRST_LOOK_MS = 3000;
const LOOK_TRIES = 10;
const OVER_TRIES = 3;
export const SEEN_MS = 1000;
const PRINT = 'p:';
export const CHANGED_SINCE = 'the draft changed since';

let keptAlive = 0;
const lines = new Map<string, Promise<boolean>>();
const newest = new Map<string, AboutDesk>();
const doubting = new Set<AboutDesk>();
const opening = new Map<string, Promise<void>>();
const out = new Map<string, AboutDesk>();
const lastLive = new Map<string, number>();
const carried = new Map<string, Carried>();
const earlier: Tries[] = [];
let desks = 0;
let given = 0;
let presses = 0;

const blank = (v: unknown) => v === undefined || v === null || v === '' || v === 0 || v === false || (Array.isArray(v) && v.length === 0);

const seen = (v: unknown): unknown => {
  if (typeof v === 'string')
    return v
      .replace(/\r\n?/g, '\n')
      .replace(/(?!\n)[\p{Cc}\p{Cf}]/gu, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  if (Array.isArray(v)) return v.map(seen);
  if (v && typeof v === 'object')
    return Object.entries(v)
      .map(([k, x]) => [k, seen(x)] as const)
      .filter(([, x]) => !blank(x))
      .sort(([x], [y]) => (x < y ? -1 : 1));
  return v;
};

export function printOf(page: { blocks: readonly AboutBlock[]; cols: number }): string {
  const rows = page.blocks.map((b) =>
    Object.entries(wireBlock(b))
      .map(([k, v]) => [k, seen(v)] as const)
      .filter(([k, v]) => !blank(v) && (k !== 'bg' || b.fill === 'image'))
      .sort(([x], [y]) => (x < y ? -1 : 1))
  );
  return hashed(JSON.stringify([page.cols, rows]));
}

const versionOf = (page: AboutPage) => page.version || PRINT + printOf(page);

const stamped = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

const isOwn = (own: Record<string, number>, version: string) => {
  const cut = version.lastIndexOf('-');
  return cut > 0 && parseInt(version.slice(cut + 1), 36) <= (own[version.slice(0, cut)] ?? 0);
};

const isFromHere = (own: Record<string, number>, version: string) => Object.hasOwn(own, version.slice(0, Math.max(0, version.lastIndexOf('-'))));

const knows = (made: MadeOn, version: string) => version === made.base || made.sent.includes(version) || isOwn(made.own, version);

const unstamped = (version: string) => version.startsWith('~');

const isSeen = (made: MadeOn, draft: AboutPage) => (Boolean(draft.version) && knows(made, draft.version!)) || [made.opened, ...made.prints].includes(PRINT + printOf(draft));

const hasWords = (edit: KeptEdit) => PRINT + printOf(edit) !== edit.opened;

export function foundIn(edit: MadeOn & Partial<Pick<KeptCopy, 'timed' | 'typed' | 'pressed' | 'unsure' | 'unread' | 'at'>>, draft: AboutPage, read?: Written | null, here = false): Found {
  const print = PRINT + printOf(draft);
  const told = !draft.version || edit.base.startsWith(PRINT);
  if (!told && edit.whole.includes(draft.version!)) return 'same';
  if (!told && edit.unread) return isSeen(edit, draft) ? 'ours' : 'newer';
  if (edit.unsure) return 'unsure';
  if (told && [edit.opened, ...edit.prints].includes(print)) return 'ours';
  const timed = edit.timed || edit.typed;
  if (!draft.version) return timed ? 'unsure' : 'newer';
  if (!told && (knows(edit, draft.version) || (unstamped(draft.version) && edit.prints.includes(print)))) return 'ours';
  if (!timed) return told ? 'newer' : 'unsure';
  const written = { ...read, age: draft.age ?? undefined, now: draft.now ?? undefined };
  const chosen = edit.pressed ? orderOf(edit.pressed.typed, written, edit.pressed.at) : 'before';
  const order = chosen === 'before' ? orderOf(edit.typed, written, edit.at) : chosen;
  if (order === 'after') return told || here ? 'ours' : 'newer';
  return order === 'before' && !unstamped(draft.version) ? 'newer' : 'unsure';
}

const writtenAt = (asked: When, age: unknown, now: unknown): Written => ({
  age: typeof age === 'number' ? age : 0,
  now: typeof now === 'number' ? now : undefined,
  asked,
  answered: rightNow()
});

function movedTo(err: unknown, asked = rightNow()): Other | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const { code, version, age, now } = (err.data ?? {}) as { code?: unknown; version?: unknown; age?: unknown; now?: unknown };
  return code === 'draft_moved' && typeof version === 'string' ? { version, ...writtenAt(asked, age, now) } : null;
}

export const draftMoved = (err: unknown): boolean => movedTo(err) !== null;

const blamedIn = (err: unknown): string | null => {
  const data = err instanceof ApiError && err.status === 400 ? err.data : null;
  return data && typeof data === 'object' && 'block' in data && typeof data.block === 'string' ? data.block : null;
};
const unanswered = (err: unknown): boolean => !(err instanceof ApiError) || err.status >= 500;

async function readDraft(name: string, timeoutMs?: number): Promise<DraftRead> {
  const { asked, draft } = await askDraft(name, timeoutMs);
  return { draft, written: typeof draft.age === 'number' ? writtenAt(asked, draft.age, draft.now) : null };
}

const spanOf = (edit: Typed): Span | null => (edit.tick === Number.NEGATIVE_INFINITY ? (edit.typed ?? null) : serverTime(edit));

const orderFor = (edit: Typed, written: Written): Order => (edit.tick === Number.NEGATIVE_INFINITY ? orderOf(edit.typed, written, edit.day) : orderNow(edit, written));

const sizeOf = (list: AboutBlock[]) => new Blob([JSON.stringify(list)]).size + 100;

const timeFor = (size: number) => SAVE_GIVE_UP_MS + Math.ceil(size / SLOWEST_BYTES_PER_MS);

const loggedOut = () => lastLogin().split(' ')[1];


class Overtaken extends Error {}

const notLoggedIn = () => new Overtaken('not logged in');

const movedOn = () => new Overtaken(CHANGED_SINCE);

class GaveWay extends Error {}

const lastPress = new Map<string, number>();
const newestPress = (name: string) => lastPress.get(name) ?? 0;

const noAnswer = () => new Error('no answer');

const reasonOf = (err: unknown): unknown => {
  if (!(err instanceof Error)) return null;
  if (TIMED_OUT.includes(err.name)) return noAnswer();
  return err instanceof Overtaken && ['left', 'newer'].includes(err.message) ? movedOn() : err;
};

export const isUnsentOf = (unsent: Unsent | null, id: string | null): boolean => id !== null && unsent?.owner === id;

export class AboutDesk {
  readonly name: string;
  pcols: number | undefined;
  readonly latest: { current: AboutBlock[] };
  readonly latestCols: { current: number };
  past: Snap[] = [];
  future: Snap[] = [];
  changed: boolean;
  cut = false;
  unsaved = false;
  sending = false;
  finishing = false;
  private readonly mark: Tries = { name: '', id: null, nth: ++desks, key: stamped(), n: 0, sent: [], prints: [] };
  private readonly by = Math.random().toString(36).slice(2);
  private readonly aside: Seen[];
  private readonly from: Source | undefined;
  private id = idOfThisLogin();
  private readonly owner: string | null;
  private out = loggedOut();
  private base: string;
  private opened: string;
  private stamps: Record<string, number> = {};
  private sent: string[] = [];
  private whole: string[] = [];
  private prints: string[] = [];
  private bare: boolean;
  private seen: { print: string; at: When } | null = null;
  private asks: MadeOn | null = null;
  private readonly older: Seen[];
  private readonly unseen: Seen[];
  private beside: string[] = [];
  private careful: boolean;
  private dirty = false;
  private edited: Edited;
  private chosen: Edited | null = null;
  private pressedAt: Edited | null = null;
  private noted = 0;
  private typings = 0;
  private answered = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last: Promise<boolean> = Promise.resolve(true);
  private wired: AboutBlock[] | null = null;
  private watch: DeskWatch | null = null;
  private listening = false;
  private passed = false;
  private unsure = false;
  private stored = false;
  private copied = false;
  private away = false;
  private pressing = false;
  private asking = false;
  private refused = false;
  barred: Error | null = null;
  blamed: string | null = null;
  why = '';
  unread = false;
  private returned = false;
  private wrote = false;
  private seenIn: ReturnType<typeof setTimeout> | null = null;
  private closes = false;
  turns = 0;
  tells = false;
  private newer: DraftRead | null = null;
  private reading: Promise<DraftRead> | null = null;
  private pressedIn = 0;
  private went = false;
  private goes = false;
  private phone = false;
  private left = false;
  private nthPress = 0;
  private givenAtPress = 0;
  private failure: unknown = null;
  private pressOver: Promise<void> = Promise.resolve();
  private endPress: () => void = () => undefined;
  private placing: Edited | null = null;
  private reset: Reset | null = null;
  private onPress: OnPress | null = null;
  private wentLive: string[] = [];
  private curable = false;
  private linkReturned = false;
  private doubt: Doubt | null = null;
  private readonly looks: AskAgain = askAgain(
    () => void this.look(),
    () => this.doubt !== null && (this.watch !== null || this.left) && this.own(),
    LOOK_TRIES
  );
  private readonly again: AskAgain = askAgain(
    () => this.retry(),
    () => this.watch !== null && this.unsaved && !this.dirty && !this.sending && newest.get(this.name) === this && this.own()
  );

  constructor(name: string, draft: AboutPage, kept?: KeptEdit, aside: Seen[] = [], known: MadeOn | undefined = kept, asks = false, older: Seen[] = [], unseen: Seen[] = []) {
    this.name = name;
    this.aside = aside;
    this.older = older;
    this.unseen = unseen;
    this.pcols = draft.pcols;
    this.owner = this.id ?? draft.owner ?? null;
    this.changed = Boolean(draft.changed);
    this.cut = Boolean(draft.cut);
    this.base = versionOf(draft);
    this.opened = PRINT + printOf(draft);
    this.bare = !draft.version;
    this.careful = kept !== undefined;
    const cols = colsOf((kept ?? draft).cols);
    this.latestCols = { current: cols };
    this.latest = { current: gridded((kept ?? draft).blocks, cols) };
    if (known) this.stamps = known.own;
    if (known) this.sent = known.sent.slice(known.sent.indexOf(this.base) + 1);
    if (!newest.get(name)?.watch) newest.set(name, this);
    this.from = kept && { by: kept.by, at: kept.at, nth: kept.nth, source: kept.source };
    this.edited = kept ? { day: kept.at, tick: Number.NEGATIVE_INFINITY, nth: kept.nth, typed: kept.typed } : this.moment();
    if (!kept) return;
    this.typings = 1;
    if (kept.pressed) {
      this.chosen = { day: kept.pressed.at, tick: Number.NEGATIVE_INFINITY, nth: kept.pressed.nth, typed: kept.pressed.typed };
      this.noted = kept.pressed.nth;
    }
    if (kept.reset) this.reset = { version: null, blocks: this.latest.current };
    this.whole = kept.whole;
    this.beside = lastMarks([kept.past ?? [], kept.mark ?? []].flat());
    this.prints = this.bare ? [kept.opened, ...kept.prints] : kept.prints;
    this.changed = true;
    if (!asks) {
      void this.put(false);
      return;
    }
    this.asks = { base: kept.base, opened: kept.opened, own: kept.own, sent: kept.sent, whole: kept.whole, prints: kept.prints };
    this.unsaved = true;
    this.past = pushed(this.past, { blocks: gridded(draft.blocks, colsOf(draft.cols)), cols: colsOf(draft.cols) }, HISTORY);
  }

  private now(): Snap {
    return { blocks: this.latest.current, cols: this.latestCols.current };
  }

  private pressedScreen(): Snap | null {
    if (!this.onPress || this.onPress.over) return null;
    const { blocks, cols, runs } = this.onPress;
    if (blocks === this.latest.current && cols === this.latestCols.current) return null;
    const parts = runs.filter((run) => run.part);
    const screen = { cols, blocks: parts.length === 0 ? blocks : blocks.map((b) => ({ ...b, ...parts.find((run) => run.id === b.id)?.part })) };
    return printOf(screen) === printOf(this.now()) ? null : screen;
  }

  private waitsForPress(): boolean {
    if (!this.onPress || !this.pressedScreen()) return false;
    this.onPress.over = !this.stored;
    return this.stored;
  }

  private savedIs(saved: Snap): void {
    if (this.onPress && printOf(saved) === printOf(this.pressedScreen() ?? this.now())) this.onPress.saved = true;
  }

  private mine(): boolean {
    const id = store.get(myIdAtom);
    const now = idOfThisLogin();
    if (this.id === null && now !== null && this.owner !== null && now !== this.owner) return false;
    this.id ??= now;
    return store.get(meAtom) === this.name && (id === null || this.id === null || id === this.id);
  }

  private own(): boolean {
    return this.mine() && this.out === loggedOut();
  }

  private doubtful(): boolean {
    return !viewerSure() || (this.owner !== null && idOfThisLogin() === null);
  }

  private async sure(): Promise<void> {
    if (!this.mine()) throw notLoggedIn();
    const owner = this.id ?? this.owner;
    const { id, name } = await whoIsLoggedIn(SAVE_GIVE_UP_MS);
    const same = owner === null || id === owner;
    this.refused = !same || name !== this.name || !this.mine();
    if (this.refused) throw same && id && name !== this.name ? new Overtaken('that is not your name') : notLoggedIn();
  }

  private async bar(): Promise<void> {
    const why = await this.sure().catch((err: unknown) => err);
    if (this.refused || !this.mine()) this.barred = why instanceof Overtaken ? why : notLoggedIn();
  }

  async asOwner<T>(send: () => Promise<T>): Promise<T> {
    await this.sure();
    return send();
  }

  private async read(timeoutMs = SAVE_GIVE_UP_MS): Promise<DraftRead> {
    const read = await readDraft(this.name, timeoutMs);
    if (this.owner !== null && read.draft.owner && read.draft.owner !== this.owner) throw notLoggedIn();
    return read;
  }

  private ask(): Promise<DraftRead> {
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readPast(version: string): Promise<DraftRead> {
    if (this.newer?.draft.version === version) return this.newer;
    const read = await this.ask();
    return read.draft.version === this.base ? this.read() : read;
  }

  async check(): Promise<void> {
    if (!this.unread) return;
    const read = await this.ask();
    if (!this.unread || !this.isShown()) return;
    const { draft } = read;
    if (draft.version !== this.base && !isSeen(this.known(), draft)) {
      this.newer = read;
      this.giveWay();
    } else if (!this.touched()) {
      if (draft.version === this.base) this.unread = false;
      else this.take(draft);
    }
  }

  givesWayTo(read: DraftRead): boolean {
    const { draft } = read;
    if (!this.unread && (!draft.changed || !draft.version || knows(this.knownNow(), draft.version))) return false;
    if (draft.version === this.base || isSeen(this.known(), draft)) {
      this.unread = false;
      return false;
    }
    this.markPassed();
    this.take(draft);
    return true;
  }

  private markPassed(): void {
    if (this.unread) return;
    this.unread = true;
    this.returned = this.wrote;
    if (this.unsaved || this.dirty || this.sending) this.keep(false);
  }

  private isShown(): boolean {
    return this.watch !== null && !this.closes;
  }

  private giveWay(): void {
    if (this.newer && this.unread && this.isShown() && !this.finishing && !this.dirty && !lines.has(this.name) && this.mine() && !this.inWords()) this.take(this.newer.draft);
  }

  private hasOwnWords(): boolean {
    return this.returned || PRINT + printOf(this.now()) !== this.opened;
  }

  private inWords(): boolean {
    return this.watch?.writing?.() === true && this.hasOwnWords();
  }

  holdsBack(): boolean {
    return this.newer !== null && this.unread && this.isShown() && this.inWords();
  }

  wordsEnd(): void {
    if (!this.newer || !this.unread) return;
    void this.check().then(
      () => {
        if (this.newer && this.isShown() && !this.holdsBack() && !this.finishing && !this.dirty && !this.sending) void this.put(false);
      },
      () => this.giveWay()
    );
  }

  private take(draft: AboutPage): void {
    this.watch?.letGo?.(this.hasOwnWords());
    const words = this.now();
    const typed = this.hasOwnWords();
    const id = this.keeper();
    const copy = () => (id === null ? undefined : keptOf(id, this.name).find((edit) => edit.by === this.by));
    if (this.returned && !copy()) this.keep(false);
    const own = copy();
    if (typed && id !== null && own) keepLost(id, own, true);
    else if (!typed) this.unkeep();
    this.stopTimer();
    this.again.stop();
    this.unread = this.returned = this.wrote = this.dirty = this.sending = this.unsaved = this.careful = this.stored = this.copied = false;
    this.newer = this.onPress = this.chosen = this.reset = null;
    this.why = '';
    this.sent = [];
    this.whole = [];
    this.prints = [];
    this.beside = [];
    const cols = colsOf(draft.cols);
    this.base = versionOf(draft);
    this.opened = PRINT + printOf(draft);
    this.bare = !draft.version;
    this.pcols = draft.pcols;
    this.changed = Boolean(draft.changed);
    this.cut = Boolean(draft.cut);
    this.latest.current = gridded(draft.blocks, cols);
    this.latestCols.current = cols;
    this.past = typed ? pushed(this.past, words, HISTORY) : [];
    this.future = [];
    this.edited = this.moment();
    this.answered = this.typings;
    this.tells = typed;
    this.turns += 1;
    holdDraft(this.name, draft);
    this.watch?.replaced?.();
    this.awaitsEyes();
    this.tell();
  }

  told(): void {
    this.isTold();
    this.tells = false;
  }

  private isTold(): void {
    this.stopSeen();
    const id = this.tells ? this.keeper() : null;
    if (id !== null) noteTold(id);
  }

  private stopSeen(): void {
    if (this.seenIn !== null) clearTimeout(this.seenIn);
    this.seenIn = null;
  }

  private awaitsEyes(): void {
    this.stopSeen();
    if (this.tells && this.isShown() && document.visibilityState !== 'hidden') this.seenIn = setTimeout(() => this.isTold(), SEEN_MS);
  }

  private gave(): boolean {
    return this.finishing && this.turns !== this.pressedIn;
  }

  private keeper(): string | null {
    return this.own() && this.id !== null ? store.get(myIdAtom) : null;
  }

  private knownNow(): MadeOn {
    const made = this.known();
    const id = this.keeper();
    return id !== null && readKept(id) !== null && !this.keptElsewhere() ? { ...made, own: sentBefore(id, this.edited.nth, this.typedAt(), made.own) } : made;
  }

  private typedAt(): number {
    const { edited } = this;
    if (edited.tick === Number.NEGATIVE_INFINITY) return dayNow(edited.day, edited.typed);
    const { day, tick } = rightNow();
    return Math.min(edited.day, Math.ceil(day - (tick - edited.tick)));
  }

  private moment(): Edited {
    const id = this.keeper();
    given = Math.max(given + 1, id === null ? Date.now() : nextNth(id));
    return { ...rightNow(), nth: given };
  }

  private pick(): Edited {
    const id = this.keeper();
    const pick = this.moment();
    if (id !== null) notePick(id, pick.nth);
    return pick;
  }

  private press(): Edited {
    const id = this.keeper();
    const press = this.moment();
    this.noted = press.nth;
    if (id !== null && (this.unsaved || this.dirty || this.sending)) notePress(id, this.mark.key, press.nth);
    return press;
  }

  private keptElsewhere(aside: Seen[] = []): boolean {
    const id = this.keeper();
    const kept = id === null ? null : readKept(id);
    return kept !== null && kept.by !== this.by && !(kept.by === this.from?.by && kept.nth <= this.from.nth) && !aside.some((one) => one.by === kept.by && one.nth === kept.nth);
  }

  private known(): MadeOn {
    if (this.asks) return this.asks;
    const before = earlier.filter((one) => one.name === this.name && one.id === this.id && one.nth < this.mark.nth);
    const all = [...before, this.mark];
    return {
      base: this.base,
      opened: this.opened,
      own: mostOf(this.stamps, Object.fromEntries(all.filter((one) => one.n > 0).map((one) => [one.key, one.n]))),
      sent: [...before.flatMap((one) => one.sent), ...this.sent].slice(-SENT_MAX),
      whole: this.whole,
      prints: [...before.flatMap((one) => one.prints), ...this.prints].slice(-PRINTS_MAX)
    };
  }

  private keep(edited: boolean): void {
    const id = this.keeper();
    if (id === null || newest.get(this.name) !== this) return;
    if (!edited && this.keptElsewhere()) return;
    this.copied = true;
    this.stored = writeKept(id, { by: this.by, at: this.edited.day, nth: this.edited.nth, blocks: this.latest.current.map(wireBlock), cols: this.latestCols.current, reset: this.reset !== null, typed: spanOf(this.edited), pressed: this.pressed(), unsure: this.asks !== null, unread: this.unread || undefined, past: this.beside, ...this.known() }, this.from, this.asks !== null);
  }

  private decided(saved = false): void {
    const id = this.keeper();
    if (id === null || (!saved && !this.stored)) return;
    const older = this.older.splice(0);
    this.passes(marksOf(older));
    dropSeen(id, older);
  }

  private passes(copies: string[]): void {
    this.beside = lastMarks([...this.beside, ...copies]);
  }

  private pressed(): Pressed | undefined {
    return this.chosen ? { at: this.chosen.day, nth: this.chosen.nth, typed: spanOf(this.chosen) } : undefined;
  }

  offer(kept: KeptCopy): void {
    this.past = pushed(this.past, { blocks: gridded(kept.blocks, colsOf(kept.cols)), cols: colsOf(kept.cols) }, HISTORY);
  }

  private unkeep(): void {
    const id = this.keeper();
    if (id !== null) dropKept(id, this.by, this.from);
  }

  private tell(): void {
    this.watch?.changed();
    this.listen();
  }

  finish(goes = false): void {
    this.finishing = true;
    this.pressedIn = this.turns;
    this.barred = null;
    this.believe();
    this.onPress = goes ? { ...this.now(), nth: this.edited.nth, runs: this.carrying(), saved: false, over: false } : null;
    this.went = false;
    this.failure = null;
    this.endPress();
    this.goes = goes;
    this.phone = onPhone();
    this.nthPress = ++presses;
    this.givenAtPress = given = Math.max(given, this.edited.nth);
    if (goes) {
      lastPress.set(this.name, this.nthPress);
      out.set(this.name, this);
      this.pressOver = new Promise((done) => (this.endPress = done));
    }
    this.forgetUnsent();
    this.tell();
  }

  private pressEnds(): void {
    this.finishing = false;
    if (out.get(this.name) === this) out.delete(this.name);
    this.endPress();
  }

  stop(why: string, press?: Unfinished): void {
    this.pressEnds();
    this.letGo();
    if (this.goes && this.left) this.keepUnsent(why);
    else if (!this.went && (this.refused || !this.mine())) store.set(unsentAtom, { name: this.name, why });
    this.tell();
    this.watch?.stopped(why);
    this.giveWay();
    if (press) this.watch?.unfinished?.(press);
  }

  close(live: AboutPage | null, waits: boolean): void {
    if (this.staysOpen()) return this.goesOn(this.goes ? live : null);
    this.pressEnds();
    if (this.watch) {
      this.closes = true;
      if (this.goes) lastLive.set(this.name, this.nthPress);
      this.watch.closed?.(live, waits);
    } else if (live && this.goes) this.isLive(live);
    else if (live) holdLive(this.name, live);
  }

  lastPress(): DeskPress {
    return { phone: this.phone, published: this.goes };
  }

  private staysOpen(): boolean {
    if (!this.watch) return false;
    return this.edited.nth > this.givenAtPress || this.carrying().length > 0 || this.watch.busy?.() === true;
  }

  private goesOn(page: AboutPage | null): void {
    this.pressEnds();
    if (page) {
      if (!this.dirty && !this.sending && !this.unsaved) this.changed = Boolean(page.changed);
      this.isLive(page);
      this.watch?.landed?.(page);
    }
    this.tell();
    this.giveWay();
  }

  private isLive(page: AboutPage): void {
    if (this.nthPress < (lastLive.get(this.name) ?? 0)) return;
    lastLive.set(this.name, this.nthPress);
    const unsent = store.get(unsentAtom);
    if (unsent?.nth !== undefined && unsent.name === this.name && unsent.nth <= this.nthPress) store.set(unsentAtom, null);
    holdLive(this.name, page);
    const now = newest.get(this.name);
    if (now !== this) now?.hearsLive(page, this.nthPress);
  }

  private hearsLive(page: AboutPage, nth: number): void {
    if (!this.watch || this.finishing || this.nthPress > nth || !this.own()) return;
    if (page.version && !this.dirty && !this.sending && !this.unsaved && printOf(page) === printOf(this.now())) this.changed = Boolean(page.changed);
    this.watch.landed?.(page);
    this.tell();
  }

  private keepUnsent(why: string): void {
    const owner = this.id ?? this.owner;
    if (owner === null || newestPress(this.name) > this.nthPress) return;
    store.set(unsentAtom, { name: this.name, why: refusedFor(why, reasonOf(this.failure)), owner, nth: this.nthPress });
  }

  unsent(): string {
    const unsent = store.get(unsentAtom);
    return this.changed && isUnsentOf(unsent, this.id) ? unsent!.why : '';
  }

  forgetUnsent(): void {
    const unsent = store.get(unsentAtom);
    if (unsent && (unsent.owner === undefined || isUnsentOf(unsent, this.id))) store.set(unsentAtom, null);
  }

  isOut(): boolean {
    return this.goes && this.finishing && this.own();
  }

  isOutAlone(): boolean {
    return this.isOut() && this.left && !this.watch && viewerSure() && newest.get(this.name) === this;
  }

  comeBack(): void {
    this.unread = true;
    this.returned = true;
  }

  whenPressEnds(): Promise<void> {
    return this.pressOver;
  }

  private believe(): void {
    this.doubt = null;
    doubting.delete(this);
    this.looks.stop();
  }

  private async look(): Promise<void> {
    const { doubt } = this;
    if (!doubt) return;
    this.looks.asking();
    let page: AboutPage | null = null;
    let over = false;
    try {
      const { draft } = await this.read();
      if (draft.version === doubt.stamp) page = draft;
      else if (!draft.version || !doubt.over.includes(draft.version)) {
        const live = await askPage(this.name, { timeoutMs: SAVE_GIVE_UP_MS });
        if (printOf(live) === doubt.print) page = live;
        over = Boolean(draft.version);
      }
    } catch {
      page = null;
    }
    if (this.doubt !== doubt) return;
    if (!page && !over) {
      this.looks.missed(null);
      return;
    }
    this.believe();
    if (!page || !this.own()) return;
    if (page.version === doubt.stamp && this.since(doubt.stamp) === 0 && printOf(this.now()) === doubt.print && !this.dirty && !this.sending && !this.unsaved) {
      this.heard(page, doubt.stamp);
      this.changed = Boolean(page.changed);
    }
    this.isLive(page);
    this.watch?.landed?.(page);
    this.tell();
  }

  private letGo(): void {
    this.onPress = null;
    if (this.dirty && this.timer === null) this.wait(SAVE_WAIT_MS);
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private wait(ms: number): void {
    this.stopTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.waitsForPress()) void this.put(false);
    }, ms);
  }

  edit(blocks: AboutBlock[], cols: number, now: boolean, live?: { draft: AboutPage; version: string; changed: boolean; at: Edited; own: Record<string, number>; beside: string[] }): void {
    if (!this.watch) return;
    dropDraft(this.name);
    if (live) this.believe();
    if (live) this.unread = false;
    if (live) this.stamps = { ...this.stamps, ...live.own };
    if (live && !live.version) this.prints = [...this.prints, PRINT + printOf(live.draft)].slice(-PRINTS_MAX);
    if (!this.placing) this.asks = null;
    this.typings += 1;
    this.reset = live ? { version: !live.changed || knows(this.known(), live.version) ? live.version : '', blocks } : null;
    this.latest.current = blocks;
    this.latestCols.current = cols;
    const moment = this.placing ?? this.moment();
    if (!this.placing) this.edited = live?.at ?? moment;
    else if (!this.asks && this.placing.nth > this.edited.nth) this.edited = this.placing;
    if (this.chosen && (!this.placing || this.edited.nth > this.chosen.nth)) this.chosen = null;
    this.whole = [];
    const id = this.keeper();
    if (id !== null && !this.placing && !live && !this.unread) this.stamps = { ...this.stamps, ...sentFrom(id) };
    if (id !== null && !this.placing) this.passes(live?.beside ?? lyingBeside(id, this.unseen));
    this.dirty = true;
    this.sending = true;
    this.changed = true;
    this.stored = false;
    this.copied = false;
    if (!this.placing) this.noted = moment.nth;
    this.keep(!this.placing);
    if (!this.asks) this.decided();
    this.wait(now ? 0 : SAVE_WAIT_MS);
    this.tell();
  }

  remember(fresh: boolean): void {
    if (fresh) this.past = pushed(this.past, this.now(), HISTORY);
    this.future = [];
    this.tell();
  }

  step(way: 'undo' | 'redo'): Snap | null {
    const back = way === 'undo';
    const moved = stepped(back ? this.past : this.future, back ? this.future : this.past, this.now(), HISTORY);
    if (!moved) return null;
    this.past = back ? moved.from : moved.to;
    this.future = back ? moved.to : moved.from;
    this.tell();
    return moved.next;
  }

  private async write(blocks: AboutBlock[], cols: number, turn: DraftTurn): Promise<AboutPage> {
    const list = blocks.map(wireBlock);
    const size = sizeOf(list) + JSON.stringify(turn).length;
    const alive = keptAlive + size <= KEEPALIVE_MAX;
    if (alive) keptAlive += size;
    const asked = rightNow();
    try {
      const page = await pageOf(this.name, () => api.saveAboutDraft(this.name, list, cols, this.pcols, turn, { keepalive: alive, cache: 'no-store', timeoutMs: timeFor(size), report: !this.again.missing() }));
      hear(asked, page.now);
      return page;
    } catch (err) {
      hear(asked, movedTo(err)?.now);
      throw err;
    } finally {
      if (alive) keptAlive -= size;
    }
  }

  private turn(screen: Snap, goes = false, ahead = false, typed = Math.max(this.edited.nth, this.noted)): DraftTurn {
    const { mark } = this;
    dropDraft(this.name);
    if (mark.n === 0) {
      Object.assign(mark, { name: this.name, id: this.id });
      earlier.push(mark);
      if (earlier.length > EARLIER_MAX) earlier.shift();
    }
    const over = this.reset?.blocks === screen.blocks ? [this.reset.version || stamped(), ...(ahead ? this.sent.filter((one) => !this.wentLive.includes(one)) : [])] : [this.base.startsWith(PRINT) ? stamped() : this.base, ...this.known().sent];
    mark.n += 1;
    const stamp = stampOf(mark.key, mark.n);
    const id = this.keeper();
    if (id !== null) noteSent(id, mark.key, mark.n, typed, screen.blocks === this.latest.current && screen.cols === this.latestCols.current ? this.edited.nth : undefined);
    this.sent = [...this.sent, stamp].slice(-SENT_MAX);
    if (goes) this.wentLive = [...this.wentLive, stamp].slice(-SENT_MAX);
    this.prints = [...this.prints, PRINT + printOf(screen)].slice(-PRINTS_MAX);
    mark.sent = this.sent;
    mark.prints = this.prints;
    const later = newest.get(this.name);
    if (later && later.mark.nth > mark.nth && later.copied) later.keep(false);
    return { stamp, over };
  }

  private since(stamp: string): number {
    return this.mark.n - parseInt(stamp.slice(stamp.lastIndexOf('-') + 1), 36);
  }

  private async wire(blocks: AboutBlock[], cols: number, ahead = false): Promise<void> {
    this.wired = blocks;
    const now = () => this.latest.current === blocks && this.latestCols.current === cols;
    const turn = this.turn({ blocks, cols }, false, ahead);
    if (now()) this.whole = [...this.whole, turn.stamp].slice(-SENT_MAX);
    this.keep(false);
    const typings = now() ? this.typings : 0;
    if (!this.mine()) throw notLoggedIn();
    if (this.stored && this.doubtful()) await this.sure();
    const page = await this.write(blocks, cols, turn);
    if (!this.sent.includes(turn.stamp) || (!page.version && ahead)) return;
    this.answered = Math.max(this.answered, typings);
    this.took(page, turn.stamp, now());
    this.savedIs({ blocks, cols });
  }

  private lost(sure: boolean): void {
    this.passed = true;
    if (!sure || this.watch || newest.get(this.name) !== this) return;
    const id = this.keeper();
    const own = id === null ? undefined : keptOf(id, this.name).find((edit) => edit.by === this.by);
    if (id !== null && own && hasWords(own)) keepLost(id, own, true);
    else this.unkeep();
  }

  async readLive(oneLimit = false): Promise<{ page: AboutPage; draft: AboutPage; written: Written | null; version: string; changed: boolean; at: Edited; own: Record<string, number>; beside: string[] }> {
    const at = this.moment();
    const id = this.keeper();
    const own = id === null ? {} : sentFrom(id);
    const beside = id === null ? [] : lyingBeside(id, this.unseen);
    const { draft, written } = await this.read();
    const left = oneLimit ? Math.max(1, Math.ceil(SAVE_GIVE_UP_MS - (performance.now() - at.tick))) : SAVE_GIVE_UP_MS;
    return { page: await askPage(this.name, { timeoutMs: left }), draft, written, version: draft.version ?? '', changed: Boolean(draft.changed), at, own, beside };
  }

  private async restore(reset: Reset, pressed: boolean, from: When): Promise<void> {
    const since = pressed ? from : (this.chosen ?? this.edited);
    let other: Other | null = null;
    for (let left = LAND_TRIES; ; left--) {
      if (other || reset.version === null) {
        const { page, draft, written, version, changed } = await this.readLive();
        if (!this.mine() || this.reset !== reset) throw new Overtaken('left');
        const strange = changed && (version ? !knows(this.knownNow(), version) : !pressed && foundIn(this.known(), draft) === 'newer');
        const when = version === '' ? null : (written ?? (other?.version === version ? other : null));
        const ask = strange && version !== '' && !when && pressed;
        if (strange && !ask && (!when || orderFor(since, when) !== 'after')) {
          this.lost(false);
          throw new Overtaken('newer');
        }
        if (strange && !ask && !isSeen(this.known(), draft)) this.yieldTo({ draft, written });
        if (printOf(page) !== printOf(this.now())) {
          const pressed = this.onPress?.blocks === this.latest.current ? this.onPress : null;
          this.latest.current = gridded(page.blocks, page.cols);
          this.latestCols.current = colsOf(page.cols);
          if (pressed) Object.assign(pressed, this.now());
          this.tell();
        }
        reset.version = ask ? '' : version;
        reset.blocks = this.latest.current;
        if (!ask) this.base = version || PRINT + printOf(page);
      }
      const { current } = this.latest;
      const asked = rightNow();
      try {
        await this.wire(current, this.latestCols.current);
        if (!this.bare || this.reset !== reset) return;
        const page = await askPage(this.name, { timeoutMs: SAVE_GIVE_UP_MS });
        if (this.reset !== reset || printOf(page) === printOf(this.now())) return;
        reset.version = null;
      } catch (err) {
        other = movedTo(err, asked);
        if (!other || left <= 1) throw err;
      }
    }
  }

  private async clear(edited: When): Promise<void> {
    if (!this.bare && !this.away) return;
    const { draft } = await this.read();
    if (!this.mine() || newest.get(this.name) !== this) throw new Overtaken('left');
    if (['ours', 'same'].includes(foundIn(this.knownNow(), draft))) return;
    if (draft.version || isAfter(edited, this.firstSeen(PRINT + printOf(draft)))) return;
    this.opened = PRINT;
    this.prints = [];
    this.keep(false);
    this.lost(false);
    throw new Overtaken('newer');
  }

  private firstSeen(print: string): When {
    if (this.seen?.print !== print) this.seen = { print, at: rightNow() };
    return this.seen.at;
  }

  private async isMine(other: Other, look: boolean): Promise<'known' | 'later' | null> {
    if (knows(this.knownNow(), other.version)) return 'known';
    if (!look && !unstamped(other.version)) return null;
    const read = await this.read().catch(() => null);
    const draft = read?.draft;
    if (draft?.version === other.version && !this.unread) this.newer = read;
    if (draft?.version !== other.version || foundIn(this.knownNow(), draft) !== 'ours') return null;
    return isSeen(this.knownNow(), draft) ? 'known' : 'later';
  }

  private async holds(other: Other, blocks: AboutBlock[], cols: number, n: number): Promise<boolean> {
    const latest = () => this.latest.current === blocks && this.latestCols.current === cols && this.mark.n === n;
    if (!latest()) return false;
    const read = await this.read().catch(() => null);
    if (read?.draft.version === other.version && !this.unread) this.newer = read;
    if (read?.draft.version !== other.version || printOf(read.draft) !== printOf({ blocks, cols }) || !this.mine() || !latest()) return false;
    this.took(read.draft, stampOf(this.mark.key, n), true);
    this.savedIs({ blocks, cols });
    return true;
  }

  private async save(blocks: AboutBlock[], cols: number, pressed: boolean, from: When): Promise<void> {
    const { reset, chosen, turns } = this;
    const typed = this.edited;
    const edited = chosen ?? typed;
    if (this.careful && !pressed && this.keptElsewhere(this.aside)) throw new Overtaken('left');
    if (reset && reset.blocks === blocks) {
      if (pressed || (this.bare && this.careful)) reset.version = null;
      await this.restore(reset, pressed, from);
      if (this.reset === reset) this.reset = null;
      return;
    }
    if (this.careful && !pressed) await this.clear(edited);
    for (let left = OVER_TRIES; ; left--) {
      if (this.careful && !pressed && (!this.mine() || newest.get(this.name) !== this)) throw new Overtaken('left');
      const asked = rightNow();
      let n = 0;
      try {
        const saving = this.wire(blocks, cols);
        n = this.mark.n;
        return await saving;
      } catch (err) {
        if (this.turns !== turns) throw new GaveWay();
        const other = movedTo(err, asked);
        if (!other || left <= 1 || !this.mine()) throw err;
        await this.sure();
        if (other.version.startsWith(`${this.mark.key}-`) && this.since(other.version) < this.mark.n - n) return;
        if (this.unread) {
          await this.passUnread(other.version, turns);
          continue;
        }
        const over = orderFor(pressed ? from : edited, other) === 'after';
        const own = await this.isMine(other, !over);
        if (!own && !over) {
          if (await this.holds(other, blocks, cols, n)) return;
          if (this.edited === typed) this.lost(!this.chosen && !unstamped(other.version) && orderFor(edited, other) === 'before');
          throw err;
        }
        if (own !== 'known') {
          if (this.newer?.draft.version !== other.version) this.newer = null;
          this.markPassed();
          await this.passUnread(other.version, turns);
          continue;
        }
        this.sent = this.sent.slice(this.sent.indexOf(other.version) + 1);
        this.base = other.version;
      }
    }
  }

  private async passUnread(version: string, turns: number): Promise<void> {
    const read = await this.readPast(version);
    if (this.turns !== turns) throw new GaveWay();
    const { draft } = read;
    if (isSeen(this.known(), draft)) {
      this.sent = this.sent.slice(this.sent.indexOf(draft.version ?? '') + 1);
      this.base = versionOf(draft);
      return;
    }
    this.yieldTo(read);
  }

  private yieldTo(read: DraftRead): never {
    this.markPassed();
    this.newer = read;
    if (!this.isShown() || !this.mine()) throw movedOn();
    if ((!this.dirty || this.finishing) && !this.inWords()) this.take(read.draft);
    throw new GaveWay();
  }

  private put(pressed: boolean, careful = false, again = false, from = rightNow()): Promise<boolean> {
    this.stopTimer();
    this.dirty = this.pressedScreen() !== null;
    if (this.asks && !pressed) {
      this.sending = false;
      this.unsaved = true;
      this.tell();
      return Promise.resolve(false);
    }
    if (this.asks) {
      this.asks = null;
      this.keep(false);
      this.decided();
    }
    this.linkReturned = false;
    const { turns } = this;
    this.again.asking();
    if (!again) this.sending = true;
    const go = async (): Promise<boolean> => {
      if (before && this.last !== run) return false;
      try {
        if (this.turns !== turns) return false;
        if (before && !(this.away ? this.own() : this.mine())) {
          this.dirty = true;
          this.setAside();
          return false;
        }
        if (careful || (before && this.away)) this.careful = true;
        const { blocks, cols } = this.pressedScreen() ?? this.now();
        await this.save(blocks, cols, pressed, from);
        if (!again) this.watch?.saved();
        return true;
      } catch (err) {
        if (err instanceof GaveWay) return false;
        this.failure = err;
        this.blamed = blamedIn(err);
        this.why = whyRefused(err);
        this.unsaved = true;
        this.careful = true;
        this.curable = !(err instanceof Overtaken) && mayRecover(err);
        this.missed(err);
        if (this.onPress && err instanceof ApiError && isWriterChanged(err.data)) await this.bar();
        return false;
      } finally {
        this.unsure = false;
        this.sending = this.dirty || this.last !== run;
        if (lines.get(this.name) === run) lines.delete(this.name);
        this.tell();
        this.giveWay();
      }
    };
    const before = lines.get(this.name);
    const run: Promise<boolean> = before ? before.then(go) : go();
    this.last = run;
    lines.set(this.name, run);
    this.tell();
    return run;
  }

  private missed(err: unknown): void {
    if (!this.watch || !this.curable) return this.again.stop();
    this.again.missed(err);
    if (this.linkReturned) this.again.returned();
  }

  private retry(): void {
    const unknown = this.id !== null && idOfThisLogin() === null;
    if (unknown && viewerSure()) void refreshMeInfo();
    if (unknown || this.pressing || !viewerSure()) {
      this.again.missed(null);
      return;
    }
    void this.put(false, false, true).then((saved) => {
      if (saved) this.watch?.saved();
    });
  }

  private heard(page: AboutPage, stamp: string): void {
    const later = this.since(stamp);
    this.cut = Boolean(page.cut);
    this.bare = !page.version;
    this.opened = PRINT + printOf(page);
    this.prints = [this.opened, ...(later > 0 ? this.prints.slice(-later) : [])];
    if (later === 0 && !this.dirty && page.version === stamp) holdDraft(this.name, page);
    if (this.bare && !this.base.startsWith(PRINT)) return;
    this.base = versionOf(page);
    this.sent = later > 0 ? this.sent.slice(-later) : [];
  }

  private took(page: AboutPage, stamp: string, whole: boolean): void {
    this.heard(page, stamp);
    this.changed = !whole || (page.changed ?? true);
    this.wrote = true;
    this.unread = this.returned = false;
    this.newer = null;
    this.unsaved = false;
    this.why = '';
    this.careful = false;
    this.again.stop();
    if (whole && !this.pressing) this.chosen = null;
    if (whole && !this.pressing) this.unkeep();
    else this.keep(false);
    this.decided(true);
    const id = this.keeper();
    if (id !== null && whole) noteSavedPast(id, this.beside.splice(0));
    if (this.doubt) void this.look();
  }

  async flush(again = false): Promise<boolean> {
    this.blamed = null;
    if (this.gave() || (again && !this.mine())) return false;
    const press = this.press();
    if (this.unsaved || (this.newer && this.unread)) this.dirty = true;
    this.pressedAt = press;
    if (this.onPress) this.onPress.saved = false;
    if (!this.pressedScreen() && (again || this.dirty || this.sending)) {
      this.chosen = press;
      if (!this.asks && (this.dirty || this.sending)) this.keep(false);
    }
    if (again && !this.dirty && !this.sending) void this.put(true, false, true);
    let run: Promise<boolean>;
    let saved: boolean;
    let waited: boolean;
    do {
      const later = this.pressedScreen() !== null;
      const line = later ? lines.get(this.name) : undefined;
      if (later ? !line : this.dirty) void this.put(true, false, false, !later && isAfter(this.edited, press) ? this.edited : press);
      run = this.last;
      waited = line !== undefined && line !== run;
      if (waited) await line;
      saved = (await run) || (waited && this.onPress?.saved === true);
      if (this.gave()) return false;
    } while (run !== this.last || (this.pressedScreen() ? (saved || waited) && !this.onPress?.saved : this.dirty));
    return saved;
  }

  async goLive(send: (screen: Snap, turn: DraftTurn, timeoutMs: number) => Promise<AboutPage>): Promise<AboutPage> {
    if (this.gave()) throw movedOn();
    const over = this.onPress?.over;
    const pressed = this.pressedScreen();
    const typed = pressed ? this.onPress?.nth : undefined;
    this.letGo();
    if (over) throw movedOn();
    const screen = pressed ?? this.now();
    const from = this.typings;
    const typings = pressed ? 0 : from;
    let turn: DraftTurn = {} as DraftTurn;
    let lost: Doubt | null = null;
    const ask = async (left: number): Promise<AboutPage> => {
      turn = this.turn(screen, true, false, typed);
      if (pressed) this.keep(false);
      if (pressed && !this.stored) throw movedOn();
      this.asking = true;
      await this.sure().finally(() => (this.asking = false));
      if (this.since(turn.stamp) > 0 || (!this.stored && this.typings !== from)) throw movedOn();
      this.went = true;
      try {
        return await pageOf(this.name, () => send(screen, turn, timeFor(sizeOf(screen.blocks.map(wireBlock)))));
      } catch (err) {
        lost = unanswered(err) ? { stamp: turn.stamp, over: turn.over ?? [], print: printOf(screen) } : null;
        const other = movedTo(err);
        if (!this.stored && other?.version.startsWith(`${this.mark.key}-`) && this.since(other.version) < this.since(turn.stamp)) throw movedOn();
        if (!other || left <= 1 || !this.own() || (await this.isMine(other, false)) !== 'known' || !this.own()) throw err;
        this.sent = this.sent.slice(this.sent.indexOf(other.version) + 1);
        this.base = other.version;
        if (this.latest.current !== screen.blocks || this.latestCols.current !== screen.cols) {
          this.whole = [];
          this.keep(false);
        }
        return ask(left - 1);
      }
    };
    this.pressing = true;
    try {
      const answer = ask(OVER_TRIES).catch(async (err: unknown) => {
        if (!lost || err instanceof ApiError) throw err;
        const read = await this.read(FIRST_LOOK_MS).catch(() => null);
        if (read?.draft.version !== lost.stamp) throw err;
        return read.draft;
      });
      this.join(answer);
      const page = await answer;
      this.answered = Math.max(this.answered, typings);
      this.pressing = false;
      const known = page.version === turn.stamp || this.prints.includes(PRINT + printOf(page));
      if (known && this.sent.includes(turn.stamp)) this.heard(page, turn.stamp);
      this.leave();
      return page;
    } catch (err) {
      this.pressing = false;
      if (lost && (this.watch || this.left) && !this.isGone()) {
        this.doubt = lost;
        doubting.add(this);
        this.looks.missed(null);
      }
      if (movedTo(err)) {
        this.unsaved = true;
        this.careful = true;
        if (this.pressedAt && !isAfter(this.edited, this.pressedAt)) this.chosen = this.pressedAt;
        this.keep(false);
        this.tell();
      }
      throw err instanceof Error && TIMED_OUT.includes(err.name) ? noAnswer() : err;
    }
  }

  carry(id: string, send: (carry: Carry, dropped: () => boolean) => Promise<FilePart | null>): Promise<void> {
    let stop = (): void => undefined;
    const stopped = new Promise<never>((_, fail) => {
      stop = () => fail(new Error());
    });
    stopped.catch(() => undefined);
    const run: Carried = {
      from: this.pick(),
      desk: this,
      id,
      was: this.latest.current.find((b) => b.id === id)?.file,
      seen: Date.now(),
      failed: false,
      dropped: false,
      quit: () => {
        run.failed = true;
        if (carried.get(id) === run) carried.delete(id);
        stop();
      },
      ended: false,
      part: null,
      done: Promise.resolve()
    };
    const seen = () => {
      run.seen = Date.now();
    };
    carried.set(id, run);
    run.done = send((ask) => Promise.race([ask(seen), stopped]), () => run.dropped)
      .catch(() => null)
      .then(async (part) => {
        run.part = run.dropped ? null : part;
        if (part) await this.land(run, part);
        else run.failed = true;
        run.ended = true;
        if (carried.get(id) === run) carried.delete(id);
      });
    return run.done;
  }

  private async land(run: Carried, part: FilePart): Promise<void> {
    for (let tries = 0; tries < LAND_TRIES && carried.get(run.id) === run && this.own(); tries++) {
      const at = newest.get(this.name) ?? this;
      const block = at.latest.current.find((b) => b.id === run.id);
      if (!at.watch && opening.has(this.name)) {
        await opening.get(this.name);
        continue;
      }
      if (!block && at === this && this.turns > 0) this.fillPast(run, part);
      if (!block || block.file === part.file || (at !== this && block.file !== run.was)) return;
      if (at.watch) {
        at.placing = run.from;
        try {
          return at.watch.place(run.id, part);
        } finally {
          at.placing = null;
        }
      }
      const elsewhere = at.keptElsewhere(at.aside);
      if (!elsewhere && (await at.slip(run, part))) continue;
      if (!elsewhere && !at.passed && newest.get(this.name) === at) return;
      if (!elsewhere && at.answered === at.typings) at.unkeep();
      if (this.own() && newest.get(this.name) === at) await (opening.get(this.name) ?? openDesk(this.name).catch(() => undefined));
    }
  }

  private fillPast({ id, was }: Carried, part: FilePart): void {
    this.past = this.past.map((snap) => ({ ...snap, blocks: snap.blocks.map((b) => (b.id === id && b.file === (was ?? 0) ? { ...b, ...part, html: undefined } : b)) }));
  }

  private async slip({ id, from }: Carried, part: FilePart): Promise<boolean> {
    this.unsure = true;
    this.passed = false;
    this.whole = [];
    this.noted = Math.max(this.noted, from.nth);
    this.remember(true);
    this.reset = null;
    this.latest.current = this.latest.current.map((b) => (b.id === id ? { ...b, ...part, html: undefined } : b));
    this.changed = true;
    this.keep(false);
    let run = this.put(false, true);
    let saved = await run;
    while (run !== this.last) {
      run = this.last;
      saved = await run;
    }
    return saved;
  }

  dropUploads(): void {
    for (const run of carried.values()) {
      if (run.desk.name !== this.name) continue;
      run.dropped = true;
      run.quit();
    }
  }

  private carrying(): Carried[] {
    return [...carried.values()].filter((run) => run.desk.name === this.name && run.desk.own() && this.latest.current.some((b) => b.id === run.id));
  }

  async settled(): Promise<boolean> {
    const from = Date.now();
    const went = new Map<string, Carried>();
    const pressed = this.onPress?.runs;
    const running = () => pressed?.filter((run) => !run.ended && !run.failed) ?? this.carrying();
    for (let left = running(); left.length > 0; left = running()) {
      for (const run of left) went.set(run.id, run);
      await Promise.race([...left.map((run) => run.done), new Promise((done) => setTimeout(done, LOOK_MS))]);
      for (const run of running()) if (Date.now() - Math.max(from, run.seen) >= QUIET_MS) run.quit();
    }
    const kept = pressed ?? [...went.values()].filter((run) => !run.dropped);
    if (kept.length === 0) return false;
    const lost = kept.some((run) => run.failed && (pressed || this.latest.current.some((b) => b.id === run.id)));
    if (lost || !this.own() || newest.get(this.name) !== this) throw new Error('lost');
    return true;
  }

  waits(): boolean {
    return this.own() && !this.passed && (this.sending || this.unsaved || this.holdsBack());
  }

  loose(): boolean {
    return this.own() && this.sending && !this.stored;
  }

  touched(): boolean {
    return this.typings > 0 || this.past.length > 0 || this.finishing || this.pressing || this.dirty || this.sending || this.unsaved || uploading(this.name);
  }

  private isOthers(): boolean {
    const id = idOfThisLogin();
    const owner = this.id ?? this.owner;
    return id !== null && owner !== null && id !== owner;
  }

  private isGone(): boolean {
    return this.out !== loggedOut() || this.isOthers();
  }

  believeIfGone(): void {
    if (this.isGone()) this.believe();
  }

  isLeft(): boolean {
    if (this.watch) return false;
    if (this.isOthers()) return true;
    return store.get(meAtom) !== this.name && !(this.out === loggedOut() && (this.dirty || this.sending || this.unsaved));
  }

  owes(): boolean {
    return this.own() && !this.asks && (this.sending || this.unsaved);
  }

  async saveLast(): Promise<void> {
    if (this.onPress) this.onPress.over = true;
    if (!this.dirty) await this.last;
    for (let left = LAST_TRIES; left > 0 && this.owes(); left--) {
      const saved = await (this.dirty || !this.sending ? this.put(false, this.away, !this.dirty) : this.last);
      if (saved) this.watch?.saved();
      else if (!this.sending) return;
    }
  }

  private leave(): void {
    if (!this.mine()) return this.setAside();
    if (this.waitsForPress()) return;
    if (this.dirty || (this.unsaved && !this.sending)) void this.put(false, this.away);
  }

  private setAside(): void {
    this.stopTimer();
    this.again.stop();
    this.away = true;
    if (!this.stored && this.out === loggedOut()) return;
    this.dirty = false;
    this.sending = false;
  }

  private ahead(): void {
    this.join(this.wire(this.latest.current, this.latestCols.current, true));
  }

  private join(sent: Promise<unknown>): void {
    const line = Promise.all([lines.get(this.name), sent.catch(() => null)]).then(() => {
      if (lines.get(this.name) === line) lines.delete(this.name);
      this.giveWay();
      return true;
    });
    lines.set(this.name, line);
  }

  private readonly hidden = (): void => {
    if (document.visibilityState === 'hidden') return this.gone();
    this.awaitsEyes();
  };

  private readonly gone = (): void => {
    this.stopSeen();
    if (!this.mine()) return;
    const busy = lines.has(this.name);
    this.leave();
    if (busy && !(this.asking && this.stored) && this.sending && !this.unsaved && !this.away && !this.unsure && this.wired !== this.latest.current) this.ahead();
  };

  private listen(): void {
    const on = this.watch !== null || this.dirty || this.sending;
    if (on === this.listening) return;
    this.listening = on;
    if (on) {
      document.addEventListener('visibilitychange', this.hidden);
      window.addEventListener('pagehide', this.gone);
    } else {
      document.removeEventListener('visibilitychange', this.hidden);
      window.removeEventListener('pagehide', this.gone);
    }
  }

  open(watch: DeskWatch): () => void {
    this.watch = watch;
    this.closes = false;
    this.left = false;
    this.isTold();
    newest.set(this.name, this);
    this.out = loggedOut();
    if (this.dirty && this.timer === null) this.wait(SAVE_WAIT_MS);
    if (this.unsaved && this.curable && !this.dirty && !this.sending && !this.again.missing()) this.again.missed(null);
    const unhear = onEvents((event) => {
      if (event.type !== 'link' || event.phase !== 'open') return;
      this.linkReturned = true;
      this.again.returned();
    });
    this.listen();
    watch.changed();
    return () => {
      unhear();
      if (this.watch !== watch) return;
      this.watch = null;
      this.stopSeen();
      this.left = this.mine();
      queueMicrotask(() => {
        if (this.watch) return;
        this.again.stop();
        if (!this.left) this.believe();
        this.leave();
        this.listen();
        if (!this.left) void dropLeft(this);
      });
    };
  }
}

const workOf = (name: string): Promise<unknown>[] => [lines.get(name), opening.get(name), out.get(name)?.whenPressEnds(), ...[...carried.values()].filter((run) => run.desk.name === name).map((run) => run.done)].filter((work) => work !== undefined);

async function dropLeft(desk: AboutDesk): Promise<void> {
  for (let work = workOf(desk.name); work.length > 0; work = workOf(desk.name)) await Promise.allSettled(work);
  if (newest.get(desk.name) === desk && desk.isLeft()) newest.delete(desk.name);
}

const dropAllLeft = (): void => {
  doubting.forEach((desk) => desk.believeIfGone());
  newest.forEach((desk) => void dropLeft(desk));
};

onAccountLeft(dropAllLeft);
store.sub(myIdAtom, dropAllLeft);

onLeaving(() => {
  const desk = newest.get(store.get(meAtom) ?? '');
  return desk?.owes() ? desk.saveLast() : undefined;
});

export interface DeskHold {
  get: () => AboutDesk | null;
  set: (desk: AboutDesk | null) => void;
}

export function deskHold(): DeskHold {
  let held: AboutDesk | null = null;
  return {
    get: () => held,
    set: (desk) => {
      held = desk;
    }
  };
}

function judged(id: string | null, kept: KeptCopy[], draft: AboutPage, written: Written | null) {
  const sentHere = id === null ? {} : sentFrom(id);
  const settledHere = isOwn(sentHere, draft.version ?? '');
  const here = isFromHere(sentHere, draft.version ?? '');
  const isNewerHere = (edit: KeptCopy) => {
    const order = foundIn({ ...edit, unsure: false }, draft, written, true);
    return order === 'newer' || (order === 'unsure' && savedAfter(id!, draft.version!, edit));
  };
  const outdone = (edit: KeptCopy) => edit.lost || (settledHere && isNewerHere(edit));
  const found = new Map<KeptCopy, Found>(kept.map((edit) => [edit, outdone(edit) ? 'newer' : foundIn(edit, draft, written, here)]));
  const past = kept.flatMap((edit) => (found.get(edit) === 'same' ? (edit.past ?? []) : []));
  const gone = id === null ? [] : [...savedPast(id), ...past];
  for (const edit of kept) if (edit.mark && gone.includes(edit.mark) && found.get(edit) === 'unsure' && printOf(edit) !== printOf(draft)) found.set(edit, 'newer');
  const wentElsewhere = (edit: KeptCopy) => hasWords(edit) && (edit.lost ? edit.untold : edit.unread || !(outdone(edit) || (edit.mark && gone.includes(edit.mark))));
  return { found, past, wentElsewhere };
}

const isUnsaved = (edit: KeptCopy) => !edit.reset && hasWords(edit) && (!edit.lost || edit.untold);

function keptWaits(name: string, draft: AboutPage | null, written: Written | null = null): boolean {
  const id = store.get(meAtom) === name ? idOfThisLogin() : null;
  if (id === null || (draft?.owner && draft.owner !== id)) return false;
  const kept = keptOf(id, name);
  if (!draft || !kept.some(isUnsaved)) return kept.some(isUnsaved);
  const { found, wentElsewhere } = judged(id, kept, draft, written);
  return kept.some((edit) => isUnsaved(edit) && found.get(edit) !== 'same' && printOf(edit) !== printOf(draft) && (found.get(edit) !== 'newer' || wentElsewhere(edit)));
}

const lineDone = (name: string) => Promise.race([lines.get(name), new Promise((done) => setTimeout(done, LINE_WAIT_MS))]);

const uploading = (name: string) => [...carried.values()].some((run) => run.desk.name === name);

const isOut = (name: string) => out.get(name)?.isOut() === true;

export function heldWaits(name: string): boolean | null {
  if (isOut(name)) return false;
  const draft = heldDraft(name);
  return draft && (Boolean(draft.changed) || newest.get(name)?.waits() === true || keptWaits(name, draft));
}

export async function draftWaits(name: string): Promise<boolean> {
  while (isOut(name)) await out.get(name)!.whenPressEnds();
  if (lines.has(name)) await lineDone(name);
  const read = await readDraft(name).catch((err: unknown) => {
    if (keptWaits(name, null)) return null;
    throw err;
  });
  if (!read) return true;
  const { draft, written } = read;
  if (draft.changed || newest.get(name)?.waits() === true) return true;
  if (idOfThisLogin() === null && anyKept()) await Promise.race([refreshMeInfo(), new Promise((done) => setTimeout(done, ID_WAIT_MS))]);
  return keptWaits(name, draft, written);
}

const outAlone = (name: string): AboutDesk | null => {
  const desk = out.get(name);
  if (!desk?.isOutAlone()) return null;
  desk.comeBack();
  return desk;
};

export function heldDesk(name: string): AboutDesk | null {
  const pressed = outAlone(name);
  if (pressed) return pressed;
  const draft = viewerSure() ? heldDraft(name) : null;
  const last = newest.get(name);
  if (!draft?.owner || lines.has(name) || opening.has(name) || uploading(name) || last?.waits() || last?.loose() || keptOf(draft.owner, name).length > 0) return null;
  const desk = new AboutDesk(name, draft);
  desk.unread = true;
  return desk;
}

export function openDesk(name: string, wanted?: () => boolean): Promise<AboutDesk> {
  const pressed = wanted ? outAlone(name) : null;
  if (pressed) return Promise.resolve(pressed);
  const read = readDesk(name, wanted);
  const over = () => {
    if (opening.get(name) === ended) opening.delete(name);
  };
  const ended: Promise<void> = read.then(over, over);
  opening.set(name, ended);
  return read;
}

const madeOf = (copies: KeptCopy[]) => JSON.stringify(copies.map((edit) => ({ ...edit, at: 0, nth: edit.dated ? edit.nth : 0 })));

const seenAs = ({ by, nth, mark }: KeptCopy): Seen => ({ by, nth, mark });

async function readDesk(name: string, wanted: () => boolean = () => true): Promise<AboutDesk> {
  const check = () => {
    if (!wanted()) throw new Error('left');
  };
  if (lines.has(name)) await lineDone(name);
  check();
  if (idOfThisLogin() === null) await Promise.race([refreshMeInfo(), new Promise((done) => setTimeout(done, anyKept() ? KEPT_ID_WAIT_MS : ID_WAIT_MS))]);
  const id = store.get(meAtom) === name ? idOfThisLogin() : null;
  if (id === null && store.get(meAtom) === name && anyKept()) throw new Error('could not open the editor');
  const before = id === null ? [] : keptOf(id, name);
  const running = lines.has(name);
  const loose = newest.get(name)?.loose() === true;
  const { draft, written } = await readDraft(name);
  check();
  if (id !== null && draft.owner && draft.owner !== id) {
    await Promise.race([refreshMeInfo(), new Promise((done) => setTimeout(done, ID_WAIT_MS))]);
    check();
    if (idOfThisLogin() !== id) return readDesk(name, wanted);
    return new AboutDesk(name, draft);
  }
  const mine = store.get(meAtom) === name;
  const kept = id !== null && mine && idOfThisLogin() === id ? keptOf(id, name) : [];
  const moved = madeOf(kept) !== madeOf(before);
  const late = running || lines.has(name);
  if (mine && kept.length === 0 && (moved || (loose && late))) return readDesk(name, wanted);
  const { found, past, wentElsewhere } = judged(id, kept, draft, written);
  const latest = kept[0] && found.get(kept[0]);
  if (latest && latest !== 'ours' && latest !== 'same' && (moved || late)) return readDesk(name, wanted);
  if (id !== null) noteSavedPast(id, [...past, ...marksOf(kept.filter((edit) => found.get(edit) === 'same'))]);
  const ours = kept.find((edit) => found.get(edit) === 'ours');
  const same = kept.find((edit) => found.get(edit) === 'same');
  const aside = kept.filter((edit) => !ours && found.get(edit) === 'unsure');
  if (!draft.version) aside.forEach(unprint);
  kept.filter((edit) => found.get(edit) === 'unsure').forEach(noteUnsure);
  const isOffered = (edit: KeptCopy) => edit.lost || (edit.pressed && !edit.unread) || wentElsewhere(edit);
  const pressOf = ({ pressed: press, nth }: KeptCopy) => press?.nth ?? nth;
  const offers = kept.filter((edit) => isOffered(edit) && !edit.reset && found.get(edit) === 'newer' && printOf(edit) !== printOf(draft)).sort((a, b) => pressOf(b) - pressOf(a));
  const offered = offers[0];
  const tells = offered !== undefined && wentElsewhere(offered);
  dropCopies(kept.filter((edit) => edit !== ours && edit !== offered && !aside.includes(edit) && (!ours || (edit.base.startsWith(PRINT) && !edit.untold))));
  if (id !== null && offered && !ours) keepLost(id, offered, tells);
  const others = (shown?: KeptCopy) => (shown && !shown.dated ? aside : kept.slice(shown ? kept.indexOf(shown) + 1 : 0)).map(seenAs);
  const uploads = uploading(name);
  const later = same?.past && !uploads ? aside.find((edit) => edit.mark) : undefined;
  const last = ours || same ? later : aside[0];
  const isOlder = (edit: KeptCopy) => (ours?.past && edit.mark ? ours.past.includes(edit.mark) : found.get(edit) !== 'unsure');
  const unseen = kept.filter((edit) => edit !== ours && edit !== last && ['ours', 'unsure'].includes(found.get(edit)!) && !isOlder(edit)).map(seenAs);
  const asks = last && !draft.version ? { ...last, opened: PRINT, prints: [] } : last;
  if (asks && printOf(asks) === printOf(draft)) {
    if (id !== null) noteSavedPast(id, marksOf([asks]));
    dropCopies([asks]);
    return new AboutDesk(name, draft, undefined, others(last), same ?? asks, false, [], unseen);
  }
  const desk = new AboutDesk(name, draft, ours ?? asks, others(ours ?? last), ours ?? same ?? asks, asks !== undefined, asks && aside.slice(aside.indexOf(last!) + 1).map(seenAs), asks ? [] : unseen);
  const texts = new Map(offers.map((edit) => [printOf(edit), edit]).reverse() as [string, KeptCopy][]);
  if (ours || asks) return desk;
  for (const edit of texts.values()) desk.offer(edit);
  desk.tells = tells;
  return desk;
}
