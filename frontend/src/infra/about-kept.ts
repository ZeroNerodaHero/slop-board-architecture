import type { AboutBlock, AboutItem } from '@/infra/about-blocks';
import { dayNow, type Span } from '@/infra/about-clock';
import { ALIGNS, BLOCK_KINDS, BLOCKS_MAX, COLOR_KEYS, FILLS, FONTS, PHONES } from '@/infra/about-shape';
import { lastLogin } from '@/infra/login-mark';

const VERSION = 3;
const READS: unknown[] = [2, VERSION];
const PREFIX = 'about-edit:';
const OLDER_PREFIX = 'about-kept:';
const FOUND = 'about-edit-found';
const LEAVING = 'about-edit-leaving';
const SENT_PREFIX = 'about-sent:';
const SENT_DESKS = 50;
const SENT_TIMES = 100;
const PAST = ':past';
const PAST_PREFIX = 'about-past:';
const LOST = ':pressed';
const PAST_MAX = 50;
const OLDER_LEAVING = 'about-kept-leaving';
const KEPT_DAYS = 30;
const KEPT_MS = KEPT_DAYS * 86_400_000;

export interface KeptEdit {
  by: string;
  at: number;
  nth: number;
  blocks: AboutBlock[];
  cols: number;
  base: string;
  opened: string;
  own: Record<string, number>;
  sent: string[];
  whole: string[];
  prints: string[];
  reset?: boolean;
  typed?: Span | null;
  source?: Writer;
  past?: string[];
  pressed?: Pressed;
  unsure?: boolean;
  unread?: boolean;
  mark?: string;
}

export type Pressed = { at: number; nth: number; typed: Span | null };
type Writer = Pick<KeptEdit, 'by' | 'at' | 'nth'>;
export type Source = Writer & Pick<KeptEdit, 'source'>;
export type Seen = Pick<KeptEdit, 'by' | 'nth' | 'mark'>;

export type MadeOn = Pick<KeptEdit, 'base' | 'opened' | 'own' | 'sent' | 'whole' | 'prints'>;
export type KeptCopy = KeptEdit & { key: string; dated: boolean; numbered: boolean; timed: boolean; lost: boolean; untold: boolean };

type Raw = Record<string, unknown>;

export function hashed(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

const keyOf = (id: string) => `${PREFIX}${id}:${VERSION}`;

const inTab = new Map<string, { text: string; left: string | null }>();
const MOVED = '';

const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const nthOf = (raw: Raw, at = Number(raw.at) || 0): number => (Number.isSafeInteger(raw.nth) ? (raw.nth as number) : at);

const nthIn = (text: string): number => {
  try {
    return nthOf((JSON.parse(text) as Raw | null) ?? {});
  } catch {
    return 0;
  }
};

function onDevice(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function textIn(key: string): string | null {
  const stored = onDevice(key);
  const here = inTab.get(key);
  if (!here) return stored;
  if (stored === null || stored === here.left || nthIn(stored) < nthIn(here.text)) return here.text;
  inTab.delete(key);
  return stored;
}

const movedKeys = () => [...inTab.keys()].filter((key) => textIn(key) === MOVED);

function drop(key: string): void {
  inTab.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {}
  if (key.endsWith(LOST)) movedKeys().forEach(drop);
}

function put(key: string, text: string, leave = false): boolean {
  try {
    localStorage.setItem(key, text);
    inTab.delete(key);
    return true;
  } catch {
    if (!leave) drop(key);
    inTab.set(key, { text, left: leave ? onDevice(key) : null });
    return false;
  }
}

function deviceKeys(): (string | null)[] {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
  } catch {
    return [];
  }
}

const sentKeys = () => deviceKeys().filter((key) => key?.startsWith(SENT_PREFIX) === true || key?.startsWith(PAST_PREFIX) === true) as string[];

const isKept = (key: string | null): key is string => key !== null && (key.startsWith(PREFIX) || key.startsWith(OLDER_PREFIX));

const keptKeys = () => [...new Set([...deviceKeys(), ...inTab.keys()])].filter(isKept);

const isOf = (key: string, id: string) => key.startsWith(`${PREFIX}${id}:`) || key.startsWith(`${OLDER_PREFIX}${id}:`);

const loggedOut = () => lastLogin().split(' ')[1]!;

const isRaw = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

const words = (raw: unknown): raw is string[] => Array.isArray(raw) && raw.every((w) => typeof w === 'string');

const isStamp = (word: string) => /^(p:.*|~?[A-Za-z0-9-]{8,64})$/.test(word);

const isWord = (v: unknown) => v === undefined || typeof v === 'string';
const isCount = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
const isFlag = (v: unknown) => v === undefined || typeof v === 'boolean';
const isOneOf = (v: unknown, all: readonly string[]) => v === undefined || all.includes(v as string);

const isItem = (v: unknown): v is Partial<AboutItem> => isRaw(v) && isCount(v.file) && isWord(v.label) && isWord(v.href);

const WORDS = [...COLOR_KEYS, 'href', 'title', 'sub', 'md'] as const;

function blockIn(b: unknown): AboutBlock | null {
  if (!isRaw(b) || typeof b.id !== 'string' || !/^[a-z0-9-]+$/.test(b.id) || !BLOCK_KINDS.includes(b.kind as AboutBlock['kind'])) return null;
  const fine =
    [...WORDS, 'label', 'link'].every((k) => isWord(b[k])) &&
    ['col', 'row', 'w', 'h', 'file', 'bg'].every((k) => isCount(b[k])) &&
    ['video', 'socials'].every((k) => isFlag(b[k])) &&
    isOneOf(b.phone, PHONES) &&
    isOneOf(b.fill, FILLS) &&
    isOneOf(b.font, FONTS) &&
    isOneOf(b.align, ALIGNS) &&
    (b.items === undefined || (Array.isArray(b.items) && b.items.every(isItem))) &&
    (b.days === undefined || words(b.days));
  if (!fine) return null;
  const { html: _html, ...rest } = b;
  if (Array.isArray(b.items)) rest.items = b.items.map((item: Partial<AboutItem>) => ({ file: 0, label: '', href: '', ...item }));
  const empty = Object.fromEntries(WORDS.map((k) => [k, '']));
  return { ...empty, col: 1, row: 1, w: 0, h: 0, phone: 'full', fill: 'none', font: 'geist', align: 'left', file: 0, bg: 0, ...rest } as unknown as AboutBlock;
}

function blocksIn(raw: unknown): AboutBlock[] | null {
  if (!Array.isArray(raw) || raw.length > BLOCKS_MAX) return null;
  const blocks = raw.map(blockIn).filter((b) => b !== null);
  return blocks.length === raw.length && new Set(blocks.map((b) => b.id)).size === raw.length ? blocks : null;
}

function rawIn(key: string): Raw | null {
  try {
    const raw: unknown = JSON.parse(textIn(key) ?? 'null');
    return isRaw(raw) ? raw : null;
  } catch {
    return null;
  }
}

const isTime = (at: unknown): at is number => typeof at === 'number' && at > 0 && at <= Date.now();

type Notes = Record<string, { at: number; edit: string }>;

const isNote = (note: unknown): note is Notes[string] => isRaw(note) && isTime(note.at) && typeof note.edit === 'string';

let noted: Notes = {};

const notes = (): Notes => Object.fromEntries(Object.entries(rawIn(FOUND) ?? {}).filter(([, note]) => isNote(note))) as Notes;

const editOf = (key: string, raw: Raw | null) => hashed(raw?.blocks === undefined ? (textIn(key) ?? '') : JSON.stringify([key, raw.by, raw.at, raw.blocks]));

function atOf(key: string, raw: Raw | null): number {
  if (isTime(raw?.at)) return raw.at;
  const all = notes();
  const edit = editOf(key, raw);
  if (all[key]?.edit === edit) return all[key].at;
  if (noted[key]?.edit === edit && isTime(noted[key].at)) return noted[key].at;
  const at = Date.now();
  try {
    localStorage.setItem(FOUND, JSON.stringify({ ...all, [key]: { at, edit } }));
  } catch {
    noted = { ...noted, [key]: { at, edit } };
  }
  return at;
}

const spanOf = (raw: unknown): Span | null => (isRaw(raw) && isMs(raw.first) && (raw.last === null || isMs(raw.last)) ? { first: raw.first, last: raw.last } : null);

const isOwn = (raw: unknown): raw is Record<string, number> => isRaw(raw) && Object.values(raw).every((n) => Number.isSafeInteger(n));

export function sentFrom(id: string): Record<string, number> {
  try {
    const own = rawIn(SENT_PREFIX + id)?.own;
    return isOwn(own) ? own : {};
  } catch {
    return {};
  }
}

export const stampOf = (desk: string, n: number) => `${desk}-${n.toString(36)}`;

type Sent = [desk: string, n: number, nth: number, numbered?: 1, sentWith?: number];

const isTimed = (row: unknown): row is Sent => Array.isArray(row) && typeof row[0] === 'string' && Number.isSafeInteger(row[1]) && typeof row[2] === 'number';

function sentTimes(id: string): Sent[] {
  try {
    const times = rawIn(SENT_PREFIX + id)?.times;
    return Array.isArray(times) ? times.filter(isTimed) : [];
  } catch {
    return [];
  }
}

export const mostOf = (...all: Record<string, number>[]): Record<string, number> => {
  const most: Record<string, number> = {};
  for (const own of all) for (const [desk, n] of Object.entries(own)) most[desk] = Math.max(most[desk] ?? 0, n);
  return most;
};

export function sentBefore(id: string, nth: number, day: number, own: Record<string, number>): Record<string, number> {
  const others = sentTimes(id).filter(([desk, n]) => n > (own[desk] ?? 0));
  return others.some(([, , typed, numbered]) => typed > (numbered ? nth : Math.min(nth, day))) ? own : mostOf(own, ...others.map(([desk, n]) => ({ [desk]: n })));
}

export function savedAfter(id: string, version: string, { numbered, nth, pressed }: KeptCopy): boolean {
  const last = Math.max(nth, pressed?.nth ?? 0);
  return numbered && sentTimes(id).some(([desk, n, , , sentWith]) => version === stampOf(desk, n) && isMs(sentWith) && sentWith > last);
}

const pickedIn = (id: string): number => {
  const picked = rawIn(SENT_PREFIX + id)?.picked;
  return Number.isSafeInteger(picked) ? (picked as number) : 0;
};

export function noteSent(id: string, desk: string, n: number, typed: number, sentWith?: number): void {
  try {
    const { [desk]: _, ...rest } = sentFrom(id);
    const own = Object.fromEntries([...Object.entries(rest), [desk, n]].slice(-SENT_DESKS));
    localStorage.setItem(SENT_PREFIX + id, JSON.stringify({ at: Date.now(), own, times: [...sentTimes(id), [desk, n, typed, 1, sentWith]].slice(-SENT_TIMES), picked: pickedIn(id) }));
  } catch {}
}

export function notePick(id: string, nth: number): void {
  try {
    localStorage.setItem(SENT_PREFIX + id, JSON.stringify({ at: Date.now(), own: sentFrom(id), times: sentTimes(id), picked: nth }));
  } catch {}
}

export function notePress(id: string, desk: string, nth: number): void {
  try {
    const raw = rawIn(SENT_PREFIX + id);
    const times = sentTimes(id);
    const last = times.findLastIndex(([key]) => key === desk);
    if (raw && last >= 0) localStorage.setItem(SENT_PREFIX + id, JSON.stringify({ ...raw, times: times.map((row, i) => (i === last ? [desk, row[1], Math.max(row[2], nth), 1, ...row.slice(4)] : row)) }));
  } catch {}
}

export function nextNth(id: string): number {
  const now = Date.now();
  try {
    const copies = keptKeys().filter((key) => isOf(key, id)).map((key) => rawIn(key) ?? {});
    const kept = copies.flatMap((raw) => [nthOf(raw), isRaw(raw.pressed) ? nthOf(raw.pressed) : 0]);
    return Math.max(now, ...[...kept, pickedIn(id), ...sentTimes(id).map(([, , typed]) => typed)].map((nth) => nth + 1));
  } catch {
    return now;
  }
}

function madeOn(raw: Raw): MadeOn | null {
  const { base, opened, own, sent, whole, prints, pubs } = raw;
  if (typeof base !== 'string' || !words(sent)) return null;
  if (!words(whole) || !words(prints)) return words(pubs) ? { base: 'p:', opened: `p:${base}`, own: {}, sent: [], whole: [], prints: sent.map((print) => `p:${print}`) } : null;
  if (!isStamp(base)) return null;
  const made = { base, sent: sent.filter(isStamp), whole: whole.filter(isStamp) };
  if (raw.v !== VERSION) return { ...made, opened: prints[0] ?? 'p:', own: {}, prints: prints.slice(1) };
  return typeof opened === 'string' && isOwn(own) ? { ...made, opened, own, prints } : null;
}

const leftSince = (raw: Raw | null) => typeof raw?.out === 'string' && raw.out !== loggedOut() && loggedOut() !== '0';

function editIn(key: string): KeptCopy | null {
  const raw = rawIn(key);
  if (!raw || leftSince(raw) || !(key.startsWith(PREFIX) ? READS.includes(raw.v) : raw.v === undefined)) return null;
  const made = madeOn(raw);
  const blocks = blocksIn(raw.blocks);
  const at = atOf(key, raw);
  if (!made || !blocks || typeof raw.by !== 'string' || typeof raw.cols !== 'number' || Date.now() - at >= KEPT_MS) return null;
  const newForm = key.startsWith(PREFIX) && key.endsWith(`:${VERSION}`) && raw.typed !== undefined;
  const mark = !isMs(raw.at) || newForm ? undefined : hashed(JSON.stringify([raw.by, raw.at, raw.cols, raw.blocks]));
  const pressed = isRaw(raw.pressed) && isMs(raw.pressed.at) ? { at: raw.pressed.at, nth: nthOf(raw.pressed), typed: spanOf(raw.pressed.typed) } : undefined;
  const past = words(raw.past) ? raw.past : undefined;
  return { key, mark, past, pressed, lost: key.startsWith(PREFIX) && key.endsWith(LOST), untold: raw.untold === true, dated: Number.isSafeInteger(raw.nth) || isTime(raw.at), numbered: Number.isSafeInteger(raw.nth), timed: isMs(raw.at), typed: spanOf(raw.typed), source: sourceOf(raw.source), by: raw.by, at, nth: nthOf(raw, at), blocks, cols: raw.cols, reset: raw.reset === true, unsure: raw.unsure === true, unread: raw.unread === true, ...made };
}

export function keptOf(id: string, name: string): KeptCopy[] {
  const rank = (key: string) => [`${OLDER_PREFIX}${id}:${name}`, `${OLDER_PREFIX}${id}:`, keyOf(id)].indexOf(key);
  const known = (edit: KeptCopy) => (edit.key === keyOf(id) && edit.dated && !edit.unread ? { ...edit, own: sentBefore(id, edit.nth, dayNow(edit.at, edit.typed), edit.own) } : edit);
  try {
    const all = keptKeys().filter((key) => isOf(key, id));
    return all
      .map(editIn)
      .filter((edit) => edit !== null)
      .map(known)
      .sort((a, b) => b.nth - a.nth || rank(b.key) - rank(a.key));
  } catch {
    return [];
  }
}

export const lastMarks = (marks: string[]) => [...new Set([...marks].reverse())].reverse().slice(-PAST_MAX);

export const marksOf = (copies: Seen[]) => copies.flatMap(({ mark }) => mark ?? []);

export function lyingBeside(id: string, but: Seen[] = []): string[] {
  const lying = keptOf(id, '').filter((edit) => !edit.untold && !but.some((one) => one.by === edit.by && one.nth === edit.nth)).reverse();
  return lastMarks([...lying.flatMap(({ past }) => past ?? []), ...marksOf(lying)]);
}

export function savedPast(id: string): string[] {
  return [SENT_PREFIX + id + PAST, PAST_PREFIX + id].flatMap((key) => {
    const past = rawIn(key)?.past;
    return words(past) ? past : [];
  });
}

export function noteSavedPast(id: string, past: string[]): void {
  if (past.length === 0) return;
  try {
    const all = [...savedPast(id), ...past];
    const lying = marksOf(keptOf(id, '')).filter((mark) => all.includes(mark));
    localStorage.setItem(PAST_PREFIX + id, JSON.stringify({ at: Date.now(), past: lastMarks([...all, ...lying]) }));
  } catch {}
  dropCopies(keptOf(id, '').filter((edit) => edit.mark !== undefined && past.includes(edit.mark)));
}

export function readKept(id: string): KeptEdit | null {
  try {
    return editIn(keyOf(id));
  } catch {
    return null;
  }
}

const sourceOf = (raw: unknown): Writer | undefined => (isRaw(raw) && typeof raw.by === 'string' && isMs(raw.at) ? { by: raw.by, at: raw.at, nth: nthOf(raw) } : undefined);

const cameFrom = (old: Writer, from?: Source) => (old.by === from?.by && old.nth <= from.nth) || (old.by === from?.source?.by && old.nth === from.source.nth);

export function dropKept(id: string, by: string, from?: Source): void {
  try {
    for (const { key, ...edit } of keptOf(id, '')) if (edit.by === by || cameFrom(edit, from)) drop(key);
  } catch {}
}

export function dropSeen(id: string, seen: Seen[]): void {
  dropCopies(keptOf(id, '').filter((edit) => !edit.untold && seen.some((one) => one.by === edit.by && one.nth === edit.nth)));
}

export function unprint({ key }: KeptCopy): void {
  const raw = rawIn(key);
  if (READS.includes(raw?.v)) put(key, JSON.stringify({ ...raw, opened: 'p:', prints: [] }), true);
}

export function noteUnsure({ key, unsure }: KeptCopy): void {
  const raw = rawIn(key);
  if (raw && !unsure) put(key, JSON.stringify({ ...raw, unsure: true }), true);
}

function putInRoomOf(old: string, key: string, text: string): boolean {
  const stored = onDevice(old);
  if (stored === null) return false;
  try {
    localStorage.setItem(old, stored);
    localStorage.removeItem(old);
  } catch {
    return false;
  }
  if (put(key, text, true)) return true;
  try {
    localStorage.setItem(old, stored);
  } catch {}
  return false;
}

function putLost(key: string, text: string): void {
  if (put(key, text, true) || movedKeys().some((old) => putInRoomOf(old, key, text))) movedKeys().forEach(drop);
}

export function keepLost(id: string, { key, at }: KeptCopy, untold = false): void {
  const raw = rawIn(key);
  const lost = PREFIX + id + LOST;
  if (key === lost || !raw) return;
  const left = onDevice(key);
  if (left === null) inTab.delete(key);
  else inTab.set(key, { text: MOVED, left });
  putLost(lost, JSON.stringify({ ...raw, ...madeOn(raw), at, v: VERSION, reset: raw.reset || undefined, unsure: undefined, untold: untold || undefined }));
}

export function noteTold(id: string): void {
  const key = PREFIX + id + LOST;
  const raw = rawIn(key);
  if (raw?.untold) putLost(key, JSON.stringify({ ...raw, untold: undefined }));
}

export function dropCopies(copies: KeptCopy[]): void {
  for (const { key } of copies) drop(key);
}

export function writeKept(id: string, edit: KeptEdit, from?: Source, asks = false): boolean {
  const same = from?.nth === edit.nth;
  const slot = editIn(keyOf(id));
  const still = same || (slot?.by === edit.by && slot.nth === edit.nth);
  const source = same ? (from.source ?? { by: from.by, at: from.at, nth: from.nth }) : undefined;
  const text = JSON.stringify({ v: VERSION, out: loggedOut(), ...edit, source });
  const stored = put(keyOf(id), text, still);
  const over = (old: KeptCopy) => old.key !== keyOf(id) && !old.untold && old.nth <= edit.nth && (cameFrom(old, from) ? stored || !still : !asks && old.base.startsWith('p:'));
  dropCopies(keptOf(id, '').filter(over));
  return stored || put(keyOf(id), text, still);
}

const loggedIn = () => lastLogin().split(' ')[0]!;

const timesOf = (key: string) => {
  const raw = rawIn(key);
  return [...(typeof raw?.at === 'number' ? [String(raw.at)] : []), String(atOf(key, raw))];
};

export function markLeaving(): void {
  try {
    if (keptKeys().length === 0) return;
    const stored = put(LEAVING, [loggedIn(), ...keptKeys().flatMap(timesOf)].join(' '));
    if (stored) localStorage.setItem(OLDER_LEAVING, '1');
  } catch {}
}

export function anyKept(): boolean {
  try {
    return keptKeys().some((key) => editIn(key) !== null);
  } catch {
    return false;
  }
}

function dropOldKept(): void {
  const found: Notes = {};
  const now = Date.now();
  for (const key of sentKeys()) if (now - Number(rawIn(key)?.at ?? 0) >= KEPT_MS) drop(key);
  for (const key of keptKeys()) {
    const raw = rawIn(key);
    const at = atOf(key, raw);
    if (leftSince(raw) || now - at >= KEPT_MS) drop(key);
    else if (!isTime(raw?.at)) found[key] = { at, edit: editOf(key, raw) };
  }
  if (Object.keys(found).length > 0) localStorage.setItem(FOUND, JSON.stringify(found));
  else drop(FOUND);
}

function dropLeft(): void {
  const left = textIn(LEAVING)?.split(' ').slice(1) ?? [];
  for (const key of keptKeys()) if (timesOf(key).some((at) => left.includes(at))) drop(key);
}

export function keepOnlyOf(id: string): void {
  try {
    const login = textIn(LEAVING)?.split(' ')[0];
    if (login && login !== loggedIn()) dropLeft();
    for (const key of [LEAVING, OLDER_LEAVING]) drop(key);
    for (const key of keptKeys()) if (!isOf(key, id)) drop(key);
    for (const key of sentKeys()) if (![SENT_PREFIX + id, SENT_PREFIX + id + PAST, PAST_PREFIX + id].includes(key)) drop(key);
    dropOldKept();
  } catch {}
}

export function dropAllKept(): void {
  try {
    for (const key of [LEAVING, OLDER_LEAVING, FOUND, ...sentKeys(), ...keptKeys()]) drop(key);
  } catch {}
}

export function guestKept(): void {
  try {
    const mark = textIn(LEAVING);
    if (mark === null && textIn(OLDER_LEAVING) !== null) return dropAllKept();
    dropLeft();
    for (const key of [LEAVING, OLDER_LEAVING]) drop(key);
    dropOldKept();
  } catch {}
}
