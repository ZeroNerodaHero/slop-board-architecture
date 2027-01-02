import { atom } from 'jotai';

import { type GroupMember, messageOf, refusedForSure } from '@/infra/api';
import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { Overtaken, surelyNotDone } from '@/infra/press';
import type { Mark, Power, Unlisted } from '@/infra/room-changes';
import { store } from '@/infra/store';
import { isSaid, lateOf, NAMES_THE_PRESS, namedByChannel, type Titles, undone, type Unsaved, withMore, withoutPart } from '@/infra/unsaved';

export interface About {
  role?: string;
  member?: GroupMember;
  invite?: { code: string; expires_at: number | null };
  ask?: string;
  unban?: string;
  mark?: Mark;
  isBan?: boolean;
  power?: Power;
  inRow?: boolean;
  unlisted?: Unlisted;
}

export interface PressError {
  what: string | null;
  why: string;
  channel?: string;
  mayLand?: boolean;
  pressed?: number;
  title?: string;
  reason?: string;
  inForm?: boolean;
  press?: string;
  named?: string;
  about?: About;
}

export interface Refusal {
  error: PressError | null;
  unsaved: Unsaved | null;
}

type Kind = keyof Refusal;
type Place = 'line' | 'notice' | 'closed';

interface ToldPart {
  what: string;
  why: string;
  at: number;
}

interface Since {
  opening: number;
  parts: readonly ToldPart[];
}

interface InForm {
  opening: number;
  unsaved: Unsaved;
  where: Place;
  quiet: boolean;
}

interface ErrorInForm {
  opening: number;
  error: PressError;
  where: Place;
  quiet: boolean;
}

interface OpenDelete {
  error: PressError;
  where: Place;
  after: PressError | null;
  channels: readonly string[];
  isAway?: boolean;
}

export interface LineUnit {
  error: PressError | null;
  parts: readonly Unsaved[];
}

interface NoticeUp {
  errors: readonly PressError[];
  unsaved: Unsaved | null;
  isNamed?: true;
}

export interface Told {
  line: Refusal;
  where: Record<Kind, Place>;
  quiet: boolean;
  unread?: Unsaved;
  over?: readonly Unsaved[];
  form?: InForm;
  cancelled?: { form: InForm; unread: readonly ToldPart[] };
  since?: Since;
  isRead?: true;
  readErrors?: readonly PressError[];
  errorInForm?: ErrorInForm;
  deletes?: readonly OpenDelete[];
  errorAfter?: readonly string[];
  toldOver?: OpenForm;
  parts?: readonly Unsaved[];
  up?: NoticeUp;
  turn?: number;
  laterErrors?: readonly PressError[];
  later?: readonly Unsaved[];
}

export interface OpenForm {
  opening: number;
  key: string;
  besideRange?: boolean;
}

interface Edges {
  top: number;
  bottom: number;
}

const NONE: Refusal = { error: null, unsaved: null };
export const LONGEST_WAIT_MS = 2 ** 31 - 1;
const ROUNDING = 1;
const GATHER_MS = 300;
export const READ_MS = 1000;
const LONG_AGO = -Infinity;
const ASKS: Record<string, string> = { joined: 'join', left: 'leave' };

export const NOTHING_TOLD: Told = { line: NONE, where: { error: 'line', unsaved: 'line' }, quiet: false };

export const errorText = (error: PressError | null): string => {
  if (!error) return '';
  return error.what === null || NAMES_THE_PRESS.test(error.why) ? error.why : `${error.what}: ${error.why}`;
};

const deleteText = ({ title, reason }: PressError): string => `delete ${title}: ${reason}`;

const withTitle = (error: PressError, title: string): PressError => {
  const next = { ...error, title };
  return error.what === null ? { ...next, why: deleteText(next) } : next;
};

const toldInForm = (error: PressError, inForm: boolean): PressError => (error.title === undefined ? error : { ...error, inForm });

export const errorLead = (error: PressError | null, isNamed = false): string | undefined => (isNamed && error?.named ? error.named : error?.what && error.title !== undefined ? `${error.inForm ? 'channel' : error.title} ${error.what}` : undefined);

export const byChannel = (error: PressError): PressError => (error.title === undefined ? error : { ...error, why: deleteText(error) });

export const byPart = (error: PressError): PressError => (error.named === undefined ? byChannel(error) : { ...error, what: null, why: `${error.named}: ${error.reason}` });

export const readable = (words: Edges, pane: Edges): boolean => words.top >= pane.top - ROUNDING && words.bottom <= pane.bottom + ROUNDING;

function covered(line: HTMLElement, x: number, y: number): boolean {
  const front = document.elementFromPoint(x, y)?.closest('dialog:modal, [data-notice-room][popover]');
  return !!front && !front.contains(line);
}

export function lineInSight(line: HTMLElement | null, scrolls = line?.parentElement): boolean {
  const pane = scrolls?.getBoundingClientRect();
  if (!line || !pane) return false;
  const style = getComputedStyle(line);
  const [padding = 0, height = 0, letters = 0] = [style.paddingTop, style.lineHeight, style.fontSize].map((size) => parseFloat(size) || 0);
  const box = line.getBoundingClientRect();
  const top = box.top + padding + (height - letters) / 2;
  return readable({ top, bottom: top + letters }, pane) && !covered(line, box.left + 1, top + letters / 2);
}

function without(unsaved: Unsaved | null, { whats, whys }: Unsaved): Unsaved | null {
  if (!unsaved || !whys.every((why) => unsaved.whys.includes(why))) return unsaved;
  const stays = <T,>(all: readonly T[]): T[] => all.filter((_, i) => !whats.includes(unsaved.whats[i] ?? ''));
  const { named, each } = unsaved;
  const own = each && stays(each);
  const left = { ...unsaved, whats: stays(unsaved.whats), whys: unsaved.whys.filter((why) => !whys.includes(why) || own?.includes(why)), alone: false, ...(named && { named: stays(named) }), ...(own && { each: own }) };
  return left.whats.length > 0 && left.whys.length > 0 ? left : null;
}

const isNoticed = ({ where, deletes = [], up }: Told): boolean => up !== undefined || [...Object.values(where), ...deletes.map((one) => one.where)].includes('notice');

function told(now: Told, line: Refusal, kind: Kind, inSight: boolean): Told {
  const noticed = !inSight || isNoticed(now);
  const { unread, over, ...rest } = now;
  return { ...rest, line, where: { ...now.where, [kind]: noticed ? 'notice' : 'line' }, quiet: !inSight, ...(kind === 'error' && unread && { unread }), ...(kind === 'error' && over && { over }) };
}

function withLaterError(now: Told, error: PressError | null | undefined): Told {
  if (!now.up || !error || error.mayLand || now.up.errors.includes(error)) return now;
  return { ...now, laterErrors: [...(now.laterErrors ?? []), error] };
}

const closedInPlace = (now: Told, open: OpenForm | null): Told => ([now.form, now.errorInForm].some((one) => one && one.opening !== open?.opening) ? inPlace(now, open) : now);

function withDeletes(now: Told, deletes: readonly OpenDelete[]): Told {
  const { deletes: _, ...rest } = now;
  return deletes.length > 0 ? { ...rest, deletes } : rest;
}

const channelsTold = (now: Told): readonly string[] => lineParts(now).flatMap(keysOf);

const toldBefore = ({ channel = '' }: PressError, channels: readonly string[]): readonly string[] => (channels.includes(channel) ? channels.slice(0, channels.indexOf(channel)) : channels);

const withoutDelete = (now: Told, channel: string | undefined): Told => (now.deletes ? withDeletes(now, now.deletes.filter(({ error }) => error.channel !== channel)) : now);

function withDelete(now: Told, error: PressError, where: Place): Told {
  const { deletes = [] } = withoutDelete(now, error.channel);
  const next = deletes.findIndex((one) => (one.error.pressed ?? 0) > (error.pressed ?? 0));
  const at = next < 0 ? deletes.length : next;
  const later = deletes[next];
  const { after, channels } = later ? { after: later.after, channels: toldBefore(later.error, later.channels) } : { after: now.line.error, channels: channelsTold(now) };
  return withDeletes(now, [...deletes.slice(0, at), { error, where, after, channels }, ...deletes.slice(at)]);
}

const partOf = ({ channel, press }: PressError): string => channel ?? `press ${press}`;

const withoutSame = (now: Told, error: PressError): Told => (now.deletes ? withDeletes(now, now.deletes.filter((one) => partOf(one.error) !== partOf(error))) : now);

function errorBeside(now: Told): Told {
  const { line, where, deletes = [], errorAfter = [] } = now;
  const { error } = line;
  if (!error) return now;
  const next = deletes.findIndex(({ after }) => after === error);
  const at = next < 0 ? deletes.length : next;
  const old = { error, where: where.error, after: null, channels: error.channel === undefined ? [] : errorAfter };
  return { ...withDeletes(now, [...deletes.slice(0, at), old, ...deletes.slice(at)]), line: { ...line, error: null } };
}

export function withError(now: Told, error: PressError, open: OpenForm | null, inSight: boolean): Told {
  const at = closedInPlace(now, open);
  if (error.mayLand) return { ...withDelete(at, error, !inSight || isNoticed(at) ? 'notice' : 'line'), quiet: !inSight };
  const left = withoutSame(at, error);
  const isBeside = left.line.error !== null && partOf(left.line.error) !== partOf(error);
  if (isBeside && error.channel !== undefined) return { ...withDelete(left, error, !inSight || isNoticed(left) ? 'notice' : 'line'), quiet: !inSight };
  const placed = isBeside ? errorBeside(left) : withLaterError(left, left.line.error);
  return told({ ...placed, errorAfter: channelsTold(left) }, { ...left.line, error }, 'error', inSight);
}

export const withErrorInForm = (now: Told, error: PressError, open: OpenForm, inSight: boolean): Told => {
  const placed = withoutDelete(inPlace(now, open), open.key);
  const at = withLaterError(placed, placed.errorInForm?.error);
  return { ...at, errorInForm: { opening: open.opening, error: toldInForm(error, true), where: inSight && !at.up ? 'line' : 'notice', quiet: !inSight }, ...(at.form && { form: { ...at.form, quiet: !inSight } }) };
};

function errorInPlace(now: Told, open: OpenForm | null): Told {
  const { errorInForm, ...rest } = now;
  if (!errorInForm || errorInForm.opening === open?.opening) return now;
  const { where } = errorInForm;
  const error = now.up?.errors.includes(errorInForm.error) ? errorInForm.error : toldInForm(errorInForm.error, false);
  if (error.mayLand || now.line.error) return { ...withDelete(rest, error, where), quiet: true };
  return { ...rest, quiet: true, errorAfter: channelsTold(now), line: { ...now.line, error }, where: { ...now.where, error: where } };
}

const holdsDelete = (up: NoticeUp | undefined): boolean => up !== undefined && up.errors.some((one) => one.mayLand);

const withoutWords = ({ turn }: Told): Told => ({ ...NOTHING_TOLD, ...(turn && { turn }) });

const lasting = ({ deletes = [] }: Told): readonly OpenDelete[] => deletes.filter((one) => one.error.mayLand);

const isOfPress = ({ channel, press }: PressError, own: string | undefined): boolean => own !== undefined && (channel ?? press) === own;

export function pressedAgain(told: Told, open: OpenForm | null, own = open?.key): Told {
  const now = inPlace(told, open);
  const { errorInForm, up, line, where, errorAfter, laterErrors = [] } = now;
  const stays = (error: PressError) => error.mayLand === true || !isOfPress(error, own);
  const deletes = (now.deletes ?? []).filter((one) => stays(one.error));
  const error = line.error && stays(line.error) ? line.error : null;
  const later = laterErrors.filter(stays);
  return {
    ...withoutWords(told),
    ...(error && { line: { ...NOTHING_TOLD.line, error }, where: { ...NOTHING_TOLD.where, error: where.error }, quiet: true, ...(errorAfter && { errorAfter: [] }) }),
    ...(up?.errors.some(stays) && { up }),
    ...(later.length > 0 && { laterErrors: later }),
    ...(errorInForm && stays(errorInForm.error) && { errorInForm }),
    ...(deletes.length > 0 && { quiet: true, deletes: deletes.map((one) => ({ ...one, after: one.after === error ? error : null, channels: [] })) })
  };
}

const isAbout = (unsaved: Unsaved, { of = {} }: Unsaved): boolean => Object.keys(of).some((channel) => Object.hasOwn(unsaved.of ?? {}, channel));

const named = (unsaved: Unsaved): Unsaved => (unsaved.named ? unsaved : namedByChannel(unsaved));

const joined = (line: Unsaved | null, form: Unsaved): Unsaved => (!line ? form : isAbout(line, form) ? withMore(line, line.named ? named(form) : form) : withMore(named(line), named(form)));

export const lineParts = ({ parts, line: { unsaved } }: Told): readonly Unsaved[] => parts ?? (unsaved ? [unsaved] : []);

export const keysOf = ({ of = {} }: Unsaved): readonly string[] => (Object.keys(of).length > 0 ? Object.keys(of) : ['']);

function withParts(now: Told, parts: readonly Unsaved[]): Told {
  const stand = parts.flatMap(keysOf);
  const standing = (channels: readonly string[]) => channels.filter((channel) => stand.includes(channel));
  const deletes = now.deletes?.map((one) => ({ ...one, channels: standing(one.channels) }));
  return { ...now, parts, line: { ...now.line, unsaved: parts.reduce<Unsaved | null>(joined, null) }, ...(deletes && { deletes }), ...(now.errorAfter && { errorAfter: standing(now.errorAfter) }) };
}

function withPart(parts: readonly Unsaved[], next: Unsaved): readonly Unsaved[] {
  const at = parts.findIndex((one) => isAbout(one, next) || (!one.of && !next.of));
  return at < 0 ? [...parts, next] : parts.map((one, i) => (i === at ? withMore(one, one.named ? named(next) : next) : one));
}

const isOwn = ({ of }: Unsaved, open: OpenForm): boolean => of !== undefined && Object.hasOwn(of, open.key);

const isApart = ({ of }: Unsaved, open: OpenForm | null): boolean => of !== undefined && !(open && Object.hasOwn(of, open.key));

export function openFirst(unsaved: Unsaved | null, open: OpenForm | null): Unsaved | null {
  if (unsaved && !unsaved.owners) return isApart(unsaved, open) ? named(unsaved) : unsaved;
  const own = open && unsaved?.owners?.find((one) => isOwn(one, open));
  if (!own || !unsaved?.owners) return unsaved;
  const all = unsaved.owners.filter((one) => one !== own).reduce<Unsaved>((now, one) => withMore(now, one.of ? named(one) : one), { ...own, named: undefined });
  return { ...all, named: all.named ?? all.whats };
}

function beside(now: Told, open: OpenForm | null): Told {
  const parts = lineParts(now);
  const isOpen = (one: Unsaved) => open !== null && !open.besideRange && isOwn(one, open);
  const shown = [...parts.filter(isOpen), ...parts.filter((one) => !isOpen(one))].map((one) => (isOpen(one) ? { ...one, named: undefined } : one.of ? named(one) : one));
  return shown.length > 0 ? withParts(now, shown) : now;
}

export function inPlace(told: Told, open: OpenForm | null): Told {
  const now = errorInPlace(told, open);
  const { form, ...rest } = now;
  if (!form || form.opening === open?.opening) return beside(now, open);
  const wheres = now.line.unsaved ? [now.where.unsaved, form.where] : [form.where];
  const isNews = wheres.includes('notice') && wheres.some((where) => where !== 'notice');
  const unread = form.where === 'notice' ? joined(now.unread ?? null, form.unsaved) : (now.unread ?? now.line.unsaved);
  const parts = withPart(lineParts(now), form.unsaved);
  return beside({ ...withParts(rest, parts), quiet: true, ...((isNews || now.unread) && unread && { unread }), where: { ...now.where, unsaved: (['notice', 'line', 'closed'] as const).find((where) => wheres.includes(where)) ?? 'line' } }, open);
}

const allParts = (now: Told): readonly Unsaved[] => [...lineParts(now), ...(now.form ? [now.form.unsaved] : [])];

export const lateParts = (now: Told): readonly Unsaved[] => allParts(now).flatMap((one) => lateOf(one) ?? []);

const isUnsavedUp = ({ up }: Told): boolean => up !== undefined && up.errors.length === 0;

export function hushed(now: Told, open: OpenForm | null, own = open?.key): Told {
  const still = allParts(now).flatMap((one) => {
    const late = open && isOwn(one, open) ? null : lateOf(one);
    return late ? [{ ...late, late: one.late, kept: true as const }] : [];
  });
  const next = pressedAgain(now, open, own);
  if (still.length === 0) return next;
  const placed = inPlace(now, open).deletes ?? [];
  const deletes = next.deletes?.map((one) => ({ ...one, channels: placed.find(({ error }) => error === one.error)?.channels ?? [] }));
  const isStill = isUnsavedUp(now) && still.some((one) => now.up?.unsaved && isAbout(one, now.up.unsaved));
  const later = now.later?.filter((one) => lateOf(one) !== null) ?? [];
  const up = isStill && now.up && { up: now.up, ...(later.length > 0 && { later }) };
  return { ...withParts({ ...next, ...(deletes && { deletes }) }, still), ...up, where: { error: next.where.error, unsaved: now.where.unsaved }, quiet: true };
}

const stillOut = (one: Unsaved): Unsaved | null => (one.late?.isOut() ? { ...one.late.unsaved, ...(one.of && { of: one.of }), late: one.late, kept: true } : null);

export function pressedBeside(now: Told, open: OpenForm | null, own?: string): Told {
  const at = closedInPlace(now, open);
  const { form, ...rest } = at;
  const inForm = form && stillOut(form.unsaved);
  const { errorInForm: _, ...next } = hushed(rest, null, own);
  const { errorInForm } = pressedAgain(at, open, own);
  return { ...next, ...(errorInForm && { errorInForm }), ...(form && inForm && { form: { ...form, unsaved: inForm, quiet: true } }) };
}

export function leftPart(told: Told): Told {
  const now = inPlace(told, null);
  const { up } = now;
  const away = lasting(now).flatMap((one) => (one.where === 'closed' ? [] : [{ ...one, where: 'notice' as const, after: null, channels: [], isAway: true }]));
  const unread = lateParts(now).reduce<Unsaved | null>(joined, null) ?? (lineParts(now).length === 0 ? now.unread : null);
  const left = { ...withoutWords(told), ...(unread && { unread, where: { ...NOTHING_TOLD.where, unsaved: 'notice' as const } }) };
  return withDeletes({ ...left, ...(up && (holdsDelete(up) || (unread && up.unsaved === unread)) && { up }) }, away);
}

const hasLanded = ({ kept, late }: Unsaved): boolean => kept === true && late !== undefined && !late.isOut();

function withoutLate({ late, ...one }: Unsaved): Unsaved | null {
  const left = (late?.unsaved.whats ?? []).reduce<Unsaved | null>((now, what) => now && withoutPart(now, what), { ...one, kept: undefined, named: undefined });
  return left && (one.named ? namedByChannel(left) : left);
}

function withoutTries(now: Told, isOver: (one: Unsaved) => boolean): Told {
  const left = (one: Unsaved) => (isOver(one) ? withoutLate(one) : one);
  const { form, ...rest } = now;
  const inForm = form && left(form.unsaved);
  return { ...withParts(rest, lineParts(now).flatMap((one) => left(one) ?? [])), ...(form && inForm && { form: { ...form, unsaved: inForm } }) };
}

export const withoutLanded = (now: Told, phone: boolean): Told =>
  phone || now.where.unsaved === 'notice' || now.form?.where === 'notice' || !allParts(now).some(hasLanded) ? now : withoutTries(now, hasLanded);

export const withoutPress = (told: Told, press: string): Told => withoutErrors(told, (error) => error?.channel === undefined && error?.press === press);

export function withoutGone(told: Told, isHere: (channel: string) => boolean, isGone: (about: About) => boolean = () => false): Told {
  const isLost = (one: Unsaved) => one.late !== undefined && keysOf(one).every((channel) => channel !== '' && !isHere(channel));
  if (allParts(told).some(isLost)) return withoutGone(withoutTries(told, isLost), isHere, isGone);
  return withoutErrors(told, (error) => (error?.channel !== undefined && !isHere(error.channel)) || (error?.about !== undefined && isGone(error.about)));
}

function withoutErrors(told: Told, isOver: (error: PressError | null | undefined) => boolean): Told {
  const { errorInForm, ...rest } = told;
  const { deletes = [], line, laterErrors = [] } = told;
  if (![errorInForm?.error, line.error, ...deletes.map((one) => one.error), ...laterErrors].some(isOver)) return told;
  const { up, laterErrors: _, ...left } = withDeletes(isOver(errorInForm?.error) ? rest : told, deletes.filter((one) => !isOver(one.error)));
  const later = laterErrors.filter((one) => !isOver(one));
  const isUp = up && (up.errors.length === 0 || !up.errors.every(isOver));
  return { ...left, ...(isUp && { up }), ...(later.length > 0 && { laterErrors: later }), quiet: true, ...(isOver(line.error) && { line: { ...line, error: null } }) };
}

const notDoneNow = (error: PressError, what: string): PressError => ({ ...error, what, why: `${what}: ${error.reason}`, named: `${error.about?.unlisted?.name} ${what}`, about: { ...error.about, isBan: false, power: 'ban' } });

export function withNotBanned(told: Told, about: About): Told {
  const now = <T extends PressError | null>(error: T) => (error?.about === about ? notDoneNow(error, 'not banned') : error);
  return { ...told, line: { ...told.line, error: now(told.line.error) }, ...(told.laterErrors && { laterErrors: told.laterErrors.map(now) }) };
}

export const aboutsTold = ({ line, deletes = [], laterErrors = [] }: Told): readonly About[] => [line.error, ...deletes.map(({ error }) => error), ...laterErrors].flatMap((error) => error?.about ?? []);

export const withFormChanged = (now: Told, was: OpenForm | null, open: OpenForm | null): Told =>
  [was, open].some((one) => one && (now.line.error?.channel === one.key || lineParts(now).some(({ of = {} }) => Object.hasOwn(of, one.key)))) ? { ...now, quiet: true } : now;

export const isReadError = (now: Told, error: PressError): boolean => now.readErrors?.includes(error) || error === now.line.error && error.channel !== undefined && channelsTold(now).some((channel) => channel !== error.channel && !now.errorAfter?.includes(channel));

function placedErrors({ line: { error }, deletes = [], errorAfter = [] }: Told): readonly Omit<OpenDelete, 'where'>[] {
  if (error?.channel === undefined) return deletes;
  const next = deletes.findIndex(({ after }) => after === error);
  const at = next < 0 ? deletes.length : next;
  return [...deletes.slice(0, at), { error, after: null, channels: errorAfter }, ...deletes.slice(at)];
}

export function lineUnits(shown: Told, hasAway = false): readonly LineUnit[] {
  const placed = placedErrors({ ...shown, deletes: shown.deletes?.filter((one) => hasAway || !one.isAway) });
  const parts = lineParts(shown);
  const isOf = (part: Unsaved, channels: readonly (string | undefined)[]) => keysOf(part).some((key) => channels.includes(key));
  let rest: LineUnit = { error: shown.line.error?.channel === undefined ? shown.line.error : null, parts: parts.filter((part) => !isOf(part, placed.map((one) => one.error.channel))) };
  const units: LineUnit[] = [];
  for (const { error, after, channels } of placed) {
    const isFirst = after !== null && after === rest.error;
    const before = toldBefore(error, channels);
    units.push({ error: isFirst ? after : null, parts: rest.parts.filter((part) => isOf(part, before)) }, { error, parts: parts.filter((part) => isOf(part, [error.channel])) });
    rest = { error: isFirst ? null : rest.error, parts: rest.parts.filter((part) => !isOf(part, before)) };
  }
  return [...units, rest].filter((one) => one.error !== null || one.parts.length > 0);
}

export function withUnsaved(now: Told, next: Unsaved, open: OpenForm | null, sights: { line: boolean; form: boolean }): Told {
  const at = isUnsavedUp(now) ? { ...now, later: withPart(now.later ?? [], next) } : now;
  const { toldOver: _, ...more } = withNext(at, next, open, sights);
  return { ...more, ...(open && { toldOver: open }) };
}

function withNext(now: Told, { isRange, ...one }: Unsaved, open: OpenForm | null, sights: { line: boolean; form: boolean }): Told {
  const next = isRange ? named(one) : one;
  const at = closedInPlace(now, open);
  const left = withoutEnded(at);
  const isOpen = open !== null && !isRange && Object.hasOwn(next.of ?? {}, open.key);
  const parts = lineParts(left);
  if (!isOpen || (!open.besideRange && parts.some((part) => isAbout(part, next)))) {
    const more = withParts(left, withPart(parts, next));
    const after = told(more, { ...at.line, unsaved: more.line.unsaved }, 'unsaved', sights.line);
    const isBesideKept = parts.some(({ kept }) => kept);
    const hasRead = (at !== now || isBesideKept || left.isRead || left.cancelled !== undefined) && left.where.unsaved !== 'notice';
    return after.where.unsaved === 'notice' && (hasRead || at.unread) ? { ...after, unread: joined(left.unread ?? null, next) } : after;
  }
  const noticed = !sights.form || at.form?.where === 'notice' || at.up !== undefined;
  const since = toldSince(left, parts, next, open, noticed);
  return { ...withParts(left, parts), since, where: at.where, quiet: at.quiet, form: { opening: open.opening, unsaved: withMore(left.form?.unsaved ?? null, next), where: noticed ? 'notice' : 'line', quiet: !sights.form } };
}

const whyOf = ({ whats, whys, each = [] }: Unsaved, what: string): string => each[whats.indexOf(what)] ?? whys[0] ?? '';

function toldSince({ since }: Told, atTop: readonly Unsaved[], next: Unsaved, { opening }: OpenForm, noticed: boolean): Since {
  const before = since?.opening === opening ? since.parts : [];
  const isAtTop = (what: string, why: string) => atTop.some((one) => isAbout(one, next) && one.whats.includes(what) && (one.each ? whyOf(one, what) === why : one.whys.includes(why)));
  const told = next.whats.map((what) => {
    const why = whyOf(next, what);
    const was = before.find((one) => one.what === what && one.why === why);
    return { what, why, at: isAtTop(what, why) ? LONG_AGO : (was?.at ?? Date.now()) };
  });
  const parts = [...before.filter((one) => !told.some(({ what, why }) => one.what === what && one.why === why)), ...told];
  return { opening, parts: noticed ? parts.map((one) => ({ ...one, at: LONG_AGO })) : parts };
}

export function withFormCancelled(now: Told, was: OpenForm | null): Told {
  const at = withFormChanged(now, was, null);
  const { form, ...rest } = at;
  if (!form || form.where !== 'line' || form.opening !== was?.opening || at.since?.opening !== form.opening) return at;
  const { parts } = at.since;
  const unread = form.unsaved.whats.flatMap((what) => parts.findLast((one) => one.what === what) ?? []).filter((one) => Date.now() - one.at < READ_MS);
  return unread.length > 0 ? { ...rest, cancelled: { form, unread } } : at;
}

export function cancelledTold(now: Told, inSight: boolean): Told {
  const { cancelled, toldOver, ...rest } = now;
  if (!cancelled) return now;
  const { form, ...left } = withoutEnded({ ...rest, form: cancelled.form });
  if (!form) return left;
  const unread = cancelled.unread.filter(({ what }) => form.unsaved.whats.includes(what));
  if (unread.length === 0) return inPlace({ ...left, form }, null);
  const each = unread.map(({ why }) => why);
  const news = named({ ...form.unsaved, whats: unread.map(({ what }) => what), whys: [...new Set(each)], each, named: undefined });
  const placed = inPlace(left, null);
  const before = placed.unread ?? (placed.where.unsaved === 'notice' ? placed.line.unsaved : null);
  const at = isUnsavedUp(placed) ? { ...placed, later: withPart(placed.later ?? [], news) } : placed;
  const readErrors = [placed.line.error, ...(placed.deletes ?? []).map(({ error }) => error)].filter((error) => error !== null);
  const next = { ...withNext(at, form.unsaved, null, { line: inSight, form: false }), isRead: true as const, readErrors, ...(left.up && toldOver && { toldOver }) };
  return next.where.unsaved === 'notice' ? { ...next, unread: joined(before, news) } : next;
}

export function withReadAgain(now: Told, one: Unsaved): Told {
  const left = withoutEnded(closedInPlace(now, null));
  const unread = left.unread ?? (left.where.unsaved === 'notice' ? left.line.unsaved : null);
  return { ...withParts(left, withPart(lineParts(left), one)), quiet: true, isRead: true, ...(unread && { unread }) };
}

const isOver = (one: Unsaved, over: Unsaved): boolean => !over.of || !one.of || isAbout(one, over);

const lessOver = (all: readonly Unsaved[], over: Unsaved): Unsaved[] => all.flatMap((one) => (isOver(one, over) ? (without(one, over) ?? []) : one));

const withoutOver = (now: Told, over: Unsaved): Told => {
  const { form, ...rest } = now;
  const left = form && isOver(form.unsaved, over) ? without(form.unsaved, over) : form?.unsaved;
  if (form && left !== form.unsaved) return { ...rest, ...(left && { form: { ...form, unsaved: left } }) };
  const { unread, ...all } = now;
  const news = unread && lessOver(unread.owners ?? [unread], over).reduce<Unsaved | null>(joined, null);
  return { ...withParts(all, lessOver(lineParts(now), over)), ...(news && { unread: news }) };
};

export function withoutOwn(told: Told, of: Titles, open: OpenForm | null): Told {
  const { form: _form, errorInForm, unread, over = [], up, later = [], deletes = [], ...now } = inPlace(told, open);
  const stand = deletes.filter(({ error }) => error.mayLand || error.channel === undefined || !Object.hasOwn(of, error.channel));
  const isStill = up && (up.errors.length > 0 ? up.errors.some((one) => one !== errorInForm?.error || one.mayLand) : up.unsaved !== null && !keysOf(up.unsaved).every((key) => Object.hasOwn(of, key)));
  const others = later.filter((one) => !isAbout(one, { ...one, of }));
  const stays = { ...(isStill && { up }), ...(isStill && others.length > 0 && { later: others }), ...(errorInForm?.error.mayLand && { errorInForm }), ...(stand.length > 0 && { quiet: true, deletes: stand }) };
  const isOwn = (one: Unsaved) => isAbout(one, { ...one, of });
  const ended = over.filter((one) => !isOwn(one));
  const parts = lineParts(now).flatMap((one) => (isOwn(one) ? [] : one.late ? { ...one, kept: true as const } : one));
  const { error } = now.line;
  if (parts.length === 0 && error === null) return withParts({ ...withoutWords(told), ...stays }, []);
  const own = unread && parts.filter((one) => isAbout(unread, one) || (!unread.of && !one.of)).reduce<Unsaved | null>(joined, null);
  const news = !isStill && others.length > 0 ? others.reduce<Unsaved | null>(joined, null) : own;
  const where = { ...now.where, ...(parts.length === 0 && { unsaved: 'line' as const }) };
  return { ...withParts({ ...now, ...stays }, parts), where, ...(news && { unread: news }), ...(ended.length > 0 && { over: ended }) };
}

export function pressedOver(now: Told, { of = {}, stays }: Unsaved, open: OpenForm | null, sights: { line: boolean; form: boolean }): Told {
  const left = withoutOwn(now, of, open);
  const stood = stays && allParts(now).some((one) => isAbout(one, stays) && stays.whats.every((what) => one.whats.includes(what)) && stays.whys.every((why) => one.whys.includes(why)));
  if (!stood) return left;
  const isInForm = now.form !== undefined && now.form.opening === open?.opening && isAbout(now.form.unsaved, stays);
  const since = isInForm || !open ? now.since : { opening: open.opening, parts: stays.whats.map((what) => ({ what, why: whyOf(stays, what), at: LONG_AGO })) };
  const again = { ...left, ...(since && { since }) };
  const isClosed = now.where.unsaved === 'closed' || now.form?.where === 'closed';
  if (!isClosed) return withUnsaved(again, stays, open, sights);
  const next = withUnsaved(again, stays, open, { line: true, form: true });
  return { ...next, where: { ...next.where, ...(next.where.unsaved === 'line' && { unsaved: 'closed' as const }) }, ...(next.form?.where === 'line' && { form: { ...next.form, where: 'closed' as const } }) };
}

function withoutEnded({ over = [], ...now }: Told): Told {
  return over.reduce(withoutOver, now);
}

function withoutArrived(now: Told, over: Unsaved): Told {
  const { up } = now;
  const left = up?.unsaved && lessOver(up.unsaved.owners ?? [up.unsaved], over).reduce<Unsaved | null>(joined, null);
  if (up?.unsaved && !left) return noticeClosed({ ...now, over: [...(now.over ?? []), over] }, 'unsaved', true);
  return { ...withoutOver(now, over), ...(up && left && { up: { ...up, unsaved: left } }) };
}

export function withoutUnsaved({ cancelled, ...now }: Told, over: Unsaved, phone: boolean): Told {
  if (cancelled) {
    const { form, ...left } = withoutUnsaved({ ...now, form: cancelled.form }, over, phone);
    return { ...left, ...(form && { cancelled: { ...cancelled, form } }) };
  }
  const later = now.later && lessOver(now.later, over);
  if (phone && over.hasLanded) return withoutArrived({ ...now, ...(later && { later }) }, over);
  if (phone || now.where.unsaved === 'notice' || now.form?.where === 'notice') return { ...now, ...(later && { later }), over: [...(now.over ?? []), over] };
  return withoutOver(now, over);
}

function retitled(unsaved: Unsaved, titles: Titles): Unsaved {
  const { of, owners } = unsaved;
  const isNew = ([channel, title]: [string, string]) => Object.hasOwn(titles, channel) && titles[channel] !== title;
  if (!of || !Object.entries(of).some(isNew)) return unsaved;
  return { ...unsaved, of: Object.fromEntries(Object.entries(of).map(([channel, title]) => [channel, titles[channel] ?? title])), ...(owners && { owners: owners.map((one) => retitled(one, titles)) }) };
}

export function withTitles(now: Told, titles: Titles, stays: readonly PressError[] = now.up?.errors ?? []): Told {
  const { line, errorInForm, deletes = [], laterErrors = [] } = now;
  const isOld = (error: PressError | null | undefined) => error?.channel !== undefined && error.title !== undefined && !stays.includes(error) && (titles[error.channel] ?? error.title) !== error.title;
  if (![line.error, errorInForm?.error, ...deletes.map((one) => one.error), ...laterErrors].some(isOld)) return now;
  const renamed = <E extends PressError | null>(error: E): E | PressError => (error && isOld(error) ? withTitle(error, titles[error.channel ?? ''] ?? '') : error);
  const error = renamed(line.error);
  return {
    ...withDeletes(now, deletes.map((one) => ({ ...one, error: renamed(one.error), after: one.after === line.error ? error : one.after }))),
    line: { ...line, error },
    ...(errorInForm && { errorInForm: { ...errorInForm, error: renamed(errorInForm.error) } }),
    ...(now.laterErrors && { laterErrors: laterErrors.map(renamed) })
  };
}

export function toldNow(told: Told, titles: Titles): Told {
  const now = withTitles(told, titles, []);
  const { line, form, parts } = now;
  return {
    ...now,
    line: { ...line, unsaved: line.unsaved && retitled(line.unsaved, titles) },
    ...(form && { form: { ...form, unsaved: retitled(form.unsaved, titles) } }),
    ...(parts && { parts: parts.map((one) => retitled(one, titles)) })
  };
}

const channelOf = (part: string): string => part.split(' ')[0] ?? '';

export const NO_NAMES: Titles = {};

export function namesUp(kept: Titles, drawn: Unsaved | null, titles: Titles): Titles {
  if (!drawn) return NO_NAMES;
  const { of = {}, named: whole = [], undone: presses = [] } = named(drawn);
  const parts = [...Object.keys(of), ...whole, ...presses.map(({ what = '' }) => what)];
  const news = parts.filter((part) => Object.hasOwn(of, channelOf(part)) && !Object.hasOwn(kept, part));
  return news.length === 0 ? kept : { ...kept, ...Object.fromEntries(news.map((part) => [part, titles[channelOf(part)] ?? of[channelOf(part)] ?? ''])) };
}

export function withNames(drawn: Unsaved, kept: Titles): Unsaved {
  const { of: told, named, undone: presses, owners } = drawn;
  if (!told) return drawn;
  const of: Titles = Object.fromEntries(Object.entries(told).map(([channel, title]) => [channel, kept[channel] ?? title]));
  const own = (part: string): string => {
    const channel = channelOf(part);
    const title = kept[part];
    if (title === undefined || title === of[channel]) return part;
    const key = `${channel}@${part.slice(channel.length + 1)}`.replaceAll(' ', '-');
    of[key] = title;
    return key + part.slice(channel.length);
  };
  return { ...drawn, of, ...(named && { named: named.map(own) }), ...(presses && { undone: presses.map((one) => ({ ...one, ...(one.what && { what: own(one.what) }) })) }), ...(owners && { owners: owners.map((one) => withNames(one, kept)) }) };
}

export function noticeClosed(told: Told, kind: Kind, phone: boolean): Told {
  const { up, later: waiting = [], ...now } = told;
  const isNamed = (one: Unsaved) => one.of && up?.unsaved && (up.unsaved.named || !isAbout(one, up.unsaved));
  const later = waiting.flatMap((one) => (hasLanded(one) ? (withoutLate(one) ?? []) : one)).map((one) => (isNamed(one) ? named(one) : one));
  const turn = (told.turn ?? 0) + 1;
  if (kind === 'error') {
    const { errorInForm, deletes = [], laterErrors: _, ...left } = now;
    const waits = (error: PressError) => up !== undefined && !up.errors.includes(error);
    const isNext = left.line.error !== null && left.where.error === 'notice' && waits(left.line.error);
    const closed = deletes.flatMap((one) => (waits(one.error) ? one : phone || one.isAway ? [] : { ...one, where: 'closed' as const }));
    const inForm = errorInForm && (waits(errorInForm.error) ? errorInForm : phone ? undefined : { ...errorInForm, where: 'closed' as const });
    return {
      ...withDeletes(left, closed),
      ...(up && now.laterErrors && { laterErrors: now.laterErrors }),
      ...(!isNext && { line: phone ? { ...left.line, error: null } : left.line, where: { ...left.where, error: 'closed' } }),
      ...(inForm && { errorInForm: inForm }),
      turn
    };
  }
  const { form, unread: _, ...next } = withoutEnded(now);
  const unread = later.reduce<Unsaved | null>(joined, null);
  return {
    ...(phone ? withParts(next, later) : next),
    where: { ...next.where, unsaved: unread ? 'notice' : 'closed' },
    ...(form && !phone && { form: { ...form, where: 'closed' as const } }),
    ...(unread && { unread }),
    turn
  };
}

function oneError(errors: readonly PressError[]): PressError | null {
  const [first = null, ...others] = errors;
  return others.length === 0 ? first : { what: null, why: errors.map((error) => errorText(byPart({ ...error, what: error.title === undefined ? error.what : null }))).join('; ') };
}

function toTell(now: Told, phone: boolean): NoticeUp {
  const { line, where, form, errorInForm, unread, laterErrors = [] } = now;
  const all = errorInForm?.error.mayLand ? withDelete(now, errorInForm.error, errorInForm.where) : now;
  const isUp = (at: Place | undefined) => at === 'notice' || (phone && at === 'line');
  const news = (!phone || line.unsaved === null) && unread && (line.unsaved?.named ? named(unread) : unread);
  const unsaved = isUp(where.unsaved) ? news || line.unsaved : null;
  const placeOf = (error: PressError) => all.deletes?.find((one) => one.error === error)?.where ?? where.error;
  const errors = [...laterErrors, ...lineUnits(all, true).flatMap(({ error }) => (error && isUp(placeOf(error)) ? [error] : []))];
  const inForm = errorInForm && !errorInForm.error.mayLand && isUp(errorInForm.where) && errors.length === 0 ? [errorInForm.error] : [];
  const [only, ...others] = [...errors, ...inForm];
  const units = lineUnits(all);
  const isBeside = units.length > 1 || units.some(({ parts }) => parts.length > 0);
  const isNamed = !phone && only?.named !== undefined && others.length === 0 && (isBeside || only.about?.ask !== undefined);
  return { errors: [...errors, ...inForm], unsaved: form && isUp(form.where) ? joined(unsaved, form.unsaved) : unsaved, ...(isNamed && { isNamed }) };
}

export function noticeOf(now: Told, phone: boolean): Refusal & Pick<NoticeUp, 'isNamed'> {
  const { errors, unsaved, isNamed } = now.up ?? toTell(now, phone);
  return { error: oneError(errors), unsaved, ...(isNamed && { isNamed }) };
}

export function withNoticeUp(now: Told, phone: boolean): Told {
  if (now.up) return now;
  const { errors, unsaved, isNamed } = toTell(now, phone);
  if (errors.length === 0 && unsaved === null) return now;
  const { laterErrors: _, ...rest } = now;
  return { ...rest, up: { errors, unsaved: errors.length > 0 ? null : unsaved, ...(isNamed && { isNamed }) } };
}

export interface LeftRefusal {
  id: number;
  group: string;
  title: string | null;
  unsaved: Unsaved;
  held: boolean;
}

export interface PageError {
  id: number;
  group: string;
  error: string;
}

type Waiting = LeftRefusal | PageError;

const isRefusal = (one: Waiting): one is LeftRefusal => 'unsaved' in one;
type Ending = 'field' | 'not done' | 'not known';
const endingOf = ({ unsaved: { undone } }: Pick<LeftRefusal, 'unsaved'>): Ending => (!undone ? 'field' : undone.some(({ asks, tries }) => asks ?? tries) ? 'not known' : 'not done');
const ofPage = (one: Waiting): boolean => !isRefusal(one) || one.title === null;

export const waitingAtom = atom<readonly Waiting[]>([]);
const pageUpAtom = atom<string | null>(null);
export const settingsNoticeAtom = atom(false);

export const frontAtom = atom((get) => {
  if (get(settingsNoticeAtom)) return null;
  const page = get(pageUpAtom);
  const first = get(waitingAtom).find((one) => !ofPage(one) || one.group === page);
  return first && !(isRefusal(first) && first.held) ? first : null;
});

export const pageErrorOf = (front: Waiting | null, group: string): PageError | null => (front && !isRefusal(front) && front.group === group ? front : null);

export const pageRefusalOf = (front: Waiting | null, group: string): LeftRefusal | null =>
  front && isRefusal(front) && front.title === null && front.group === group ? front : null;

export const awayOf = (front: Waiting | null): LeftRefusal | null => (front && isRefusal(front) && front.title !== null ? front : null);

const titles = new Map<string, string>();
let notices = 0;

export const titleOf = (group: string): string => titles.get(group) ?? group;

const change = (edit: (now: readonly Waiting[]) => readonly Waiting[]): void => store.set(waitingAtom, edit(store.get(waitingAtom)));

const replaced = (now: readonly Waiting[], was: Waiting | undefined, next: Waiting): readonly Waiting[] =>
  was ? now.map((one) => (one === was ? next : one)) : [...now, next];

export const nameGroup = (group: string, title: string): void => void titles.set(group, title);

export function groupPageUp(group: string): () => void {
  const own = (one: Waiting) => one.group === group && ofPage(one);
  change((now) => [...now.filter((one) => !own(one)), ...now.filter(own)]);
  store.set(pageUpAtom, group);
  return () => {
    if (store.get(pageUpAtom) === group) store.set(pageUpAtom, null);
    change((now) => now.map((one) => (isRefusal(one) && own(one) ? { ...one, title: titleOf(group) } : one)));
  };
}

function gathered(id: number): void {
  if (store.get(waitingAtom).some((one) => one.id === id)) change((now) => now.map((one) => (one.id === id ? { ...one, held: false } : one)));
}

export function tellAfterLeaving(group: string, unsaved: Unsaved): void {
  change((now) => {
    const up = store.get(frontAtom);
    const was = now.filter(isRefusal).find((one) => one !== up && one.group === group && (endingOf(one) === endingOf({ unsaved }) || (isSaid(one.unsaved) && isSaid(unsaved))));
    const title = store.get(pageUpAtom) === group ? null : titleOf(group);
    if (was) return replaced(now, was, { ...was, unsaved: withMore(was.unsaved, unsaved) });
    const id = ++notices;
    setTimeout(() => gathered(id), GATHER_MS);
    return [...now, { id, group, title, unsaved, held: true }];
  });
}

export function tellEnd(group: string, doing: string, what: string | undefined, err: unknown, refused?: (why: string) => void): void {
  if (err instanceof Overtaken) return;
  if (refused && refusedForSure(err)) refused(messageOf(err));
  else tellAfterLeaving(group, undone(doing, what, err, surelyNotDone(err) ? undefined : ASKS[doing]));
}

export const closeTold = (id: number): void => change((now) => now.filter((one) => one.id !== id));

export function tellPageError(group: string, error: string): void {
  change((now) => {
    const others = now.filter((one) => isRefusal(one) || one.group !== group);
    if (!error) return others;
    const mine = now.filter((one): one is PageError => !others.includes(one));
    if (mine.some((one) => one.error === error)) return now;
    const up = pageErrorOf(store.get(frontAtom), group);
    return replaced(now, mine.find((one) => one !== up), { id: ++notices, group, error });
  });
}

onAccountLeft(() => store.set(waitingAtom, []));
