import { LEFT_WORDS, leftUnwritten, messageOf, refusedForSure } from '@/infra/api';
import { onAccountLeft, onLeaving, sameAccount } from '@/infra/atoms/auth-atoms';
import { inTurn, leaveLines, linesEnded, type Pressed, type Seen, type Turn } from '@/infra/in-turn';
import { Unknown } from '@/infra/press';

export interface Unsaved {
  whats: string[];
  whys: string[];
  each?: string[];
  owners?: Unsaved[];
  alone: boolean;
  undone?: Undone[];
  of?: Titles;
  role?: string;
  named?: string[];
  over?: true;
  stays?: Unsaved;
  page?: true;
  inSettings?: true;
  isRange?: true;
  late?: Late;
  kept?: true;
  beside?: Beside;
}

interface Beside {
  fields: Unsaved;
  after: number;
}

interface Late {
  unsaved: Unsaved;
  isOut: () => boolean;
}

export type Titles = Record<string, string>;

export interface Sent {
  n: number;
  fields: string[];
  left: string[];
}

export interface Undone {
  doing: string;
  why?: string;
  what?: string;
  sent?: Sent;
  asks?: string;
  tries?: string;
  named?: boolean;
  said?: string;
  apart?: true;
}

export type Tell = (unsaved: Unsaved | null, by?: Record<string, number>) => void;

export interface Part {
  field: string;
  what: string;
  value: string;
  by?: number;
  owed?: boolean;
  isLate?: true;
  mayLand?: () => boolean;
  whyLate?: (why: string) => string;
  answers?: string;
  stored: () => boolean;
  untold?: (n: number) => void;
}

interface Owed extends Part {
  press: number;
  by: number;
  why: string | null;
  whyOf?: number;
  unsent?: true;
  already: boolean;
}

interface Book {
  owed: Map<string, Owed>;
  known: Map<string, string>;
  refused: Map<string, { value: string; err: unknown }>;
  presses: number;
  turns: number;
  tell: Tell;
  same: () => boolean;
  ends: ((end: SavesEnd, endOf: (field: string) => SavesEnd) => void)[];
}

export type SavesEnd = 'stored' | 'not stored' | 'given up';

export interface Press {
  owes: (parts: Part[], keeps?: boolean) => void;
  done: (field: string) => void;
  overRefused: (field: string, isOver: (value: string) => boolean) => void;
  overtaken: (field: string) => void;
  failed: (err: unknown, only?: string) => void;
  keeps: (field: string, err: unknown, asked: string) => void;
  unsent: (field: string, why: string) => void;
  gone: () => void;
}

const books = new Map<string, Book>();

onAccountLeft(leaveLines);
onLeaving(linesEnded);

const isOwed = ({ owed = true }: Part): boolean => owed;

const ends = ({ answers, value }: Part, now: Owed | undefined): boolean => !now || now.why === null || now.why === answers || now.value === value;

const together = (a: string[], b: string[]): string[] => [...new Set([...a, ...b])];

const partsOf = ({ whats, named = whats }: Unsaved): string[] => named;

function eachOf(unsaved: Unsaved): string[] | null {
  const parts = partsOf(unsaved);
  const { whys, each = whys.length === 1 ? parts.map(() => whys[0] ?? '') : [] } = unsaved;
  return each.length === parts.length ? each : null;
}

const reasonsOf = (each: string[]): string[] => together(each.filter(Boolean), []);

function eachTogether(now: Unsaved, next: Unsaved): { each: string[]; whys: string[] } | null {
  const [before, after] = [eachOf(now), eachOf(next)];
  if (!before || !after) return null;
  const why = new Map(partsOf(now).map((part, i) => [part, before[i] ?? '']));
  partsOf(next).forEach((part, i) => why.set(part, after[i] ?? ''));
  const each = [...why.values()];
  return { each, whys: together(now.whys, next.whys).filter((one) => each.includes(one) || !before.includes(one)) };
}

function ownerOf({ of, whats, undone: [press] = [] }: Unsaved): string {
  const [channel] = Object.keys(of ?? {});
  return channel ?? (press ? channelIn(press.what ?? '') : whats.every((what) => what.startsWith('role ')) ? 'role' : '');
}

const ownersIn = (unsaved: Unsaved): Unsaved[] => unsaved.owners ?? [unsaved];

function ownersTogether(now: Unsaved, next: Unsaved): Unsaved[] {
  return ownersIn(next).reduce((all, one) => {
    const same = all.find((other) => ownerOf(other) === ownerOf(one));
    return same ? all.map((other) => (other === same ? withMore(other, one) : other)) : [...all, one];
  }, ownersIn(now));
}

function isReplaced({ what, sent }: Undone, presses: Undone[]): boolean {
  if (!sent) return false;
  const later = presses.flatMap((by) => (by.sent && by.sent.n > sent.n && channelIn(by.what ?? '') === channelIn(what ?? '') ? by.sent.fields : []));
  return sent.left.every((field) => later.includes(field));
}

const notReplaced = (presses: Undone[]): Undone[] => presses.filter((one) => !isReplaced(one, presses));

const withWhy = ({ undone: presses = [], whys }: Unsaved): Undone[] => (whys.length === 1 ? presses.map((one) => ({ why: whys[0], ...one })) : presses);

export function withMore(now: Unsaved | null, next: Unsaved): Unsaved {
  if (!now) return next;
  const undone = notReplaced([...withWhy(now), ...withWhy(next)]);
  const of = (now.of ?? next.of) && { ...now.of, ...next.of };
  const named = (now.named ?? next.named) && together(now.named ?? now.whats, next.named ?? next.whats);
  const isOne = !now.owners && !next.owners && ownerOf(now) === ownerOf(next);
  const merged = isOne && named && of && eachTogether(now, next);
  return {
    whats: together(now.whats, next.whats),
    whys: undone.length > 0 && undone.every(({ why }) => why) ? reasonsOf(undone.map(({ why = '' }) => why)) : together(now.whys, next.whys),
    alone: false,
    ...(undone.length > 0 && { undone }),
    ...(of && { of }),
    ...(now.role !== undefined && now.role === next.role && { role: now.role }),
    ...(named && { named }),
    ...merged,
    ...((next.late ?? now.late) && { late: next.late ?? now.late }),
    ...(!isOne && { owners: ownersTogether(now, next) })
  };
}

export function withoutPart(unsaved: Unsaved, part: string): Unsaved | null {
  const { whats, each = [] } = unsaved;
  const left = whats.flatMap((what, i) => (what === part ? [] : [[what, each[i] ?? ''] as const]));
  if (left.length === 0) return null;
  const why = left.map(([, one]) => one);
  return { ...unsaved, whats: left.map(([what]) => what), whys: reasonsOf(why), each: why };
}

export function namedByChannel(unsaved: Unsaved): Unsaved {
  const [channel] = Object.keys(unsaved.of ?? {});
  return channel ? { ...unsaved, named: unsaved.whats.map((what) => channel + what.slice(what.indexOf(' '))) } : unsaved;
}

export function lateOf({ late, of }: Unsaved): Unsaved | null {
  return late?.isOut() ? namedByChannel({ ...late.unsaved, ...(of && { of }) }) : null;
}

export function namesOf(whats: string[]): string {
  const [first = '', second = ''] = whats;
  const group = `${first.split(' ')[0]} `;
  const alike = whats.every((what) => what.startsWith(group));
  if (whats.length > 2) return alike ? `${group}changes` : 'changes';
  return second ? `${first} and ${alike ? second.slice(group.length) : second}` : first;
}

export function partsText(whats: string[], each: string[]): { text: string; what: string } {
  const [first = '', ...rest] = whats;
  const group = `${first.split(' ')[0]} `;
  const named = [first, ...rest.map((what) => (what.startsWith(group) ? what.slice(group.length) : what))];
  return { text: `not saved: ${each.filter(Boolean).join(', ')}`, what: `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` };
}

const channelIn = (what: string): string => what.split(' ')[0] ?? '';

const titleIn = (of: Titles, word: string): string => (Object.hasOwn(of, word) ? (of[word] ?? word) : word);

const titled = (what: string, of: Titles): string => titleIn(of, channelIn(what)) + what.slice(channelIn(what).length);

function withTitles(unsaved: Unsaved): Unsaved {
  const { named, undone: presses, of } = unsaved;
  if (!of) return unsaved;
  return {
    ...unsaved,
    ...(named && { named: together(named.map((what) => titled(what, of)), []) }),
    ...(presses && {
      undone: presses.map(({ what, tries, ...one }) => ({
        ...one,
        what: what && titled(what, of),
        ...(tries && { tries: tries.split(' ').map((word) => titleIn(of, word)).join(' ') })
      }))
    })
  };
}

const PARTS_IN_ORDER = ['visibility', 'cooldown', 'about', 'name'];

const placeOf = (what: string): number => PARTS_IN_ORDER.indexOf(what.slice(channelIn(what).length + 1));

const byPart = <T>(whats: string[], along: T[]): T[] =>
  along.length !== whats.length
    ? along
    : along
        .map((one, i) => [placeOf(whats[i] ?? ''), one] as const)
        .sort(([a], [b]) => a - b)
        .map(([, one]) => one);

const areOfOne = (whats: string[]): boolean => whats.every((what) => channelIn(what) === channelIn(whats[0] ?? ''));

export function inPartOrder(unsaved: Unsaved): Unsaved {
  const { whats, named, whys, each, of = {}, undone: presses = [] } = unsaved;
  if (presses.length > 0) {
    const ofPresses = presses.map(({ what = '' }) => what);
    if (!areOfOne(ofPresses) || presses.some((one) => !one.named || one.doing !== presses[0]?.doing)) return unsaved;
    const inOrder = byPart(ofPresses, presses);
    return { ...unsaved, whys: reasonsOf(inOrder.map(({ why = '' }) => why)), undone: inOrder };
  }
  const parts = named ?? whats;
  const first = channelIn(parts[0] ?? '');
  const isChannel = named ? Object.hasOwn(of, first) : first === 'channel' && Object.keys(of).length < 2;
  if (!isChannel || !areOfOne(parts)) return unsaved;
  const ofEach = each?.length === parts.length ? byPart(parts, each) : null;
  const reasons = ofEach ? reasonsOf(ofEach) : byPart(parts, whys);
  return { ...unsaved, whats: byPart(parts, whats), whys: reasons, ...(named && { named: byPart(parts, named) }), ...(ofEach && { each: ofEach }) };
}

export function partsTold(unsaved: Unsaved): { text: string; what: string } | null {
  const { of, named, each = [] } = unsaved;
  const parts = partsOf(unsaved);
  if (!of || parts.length < 3 || each.length !== parts.length || reasonsOf(each).length < 2 || !areOfOne(parts)) return null;
  const { text, what } = partsText(parts, each);
  return { text, what: named ? titled(what, of) : what };
}

const listed = (all: string[]): string => [all.slice(0, -1).join(', '), all.at(-1) ?? ''].filter(Boolean).join(' and ');

function titlesOfOwner(owner: Unsaved): string[] {
  const { undone: presses = [] } = withTitles(inPartOrder(owner));
  const { named = [], of = {} } = inPartOrder(owner);
  const names = together(named.map(channelIn), []);
  if (presses.length === 0 && names.length > 1) return names.map((name) => `${namesOf(named.filter((what) => channelIn(what) === name).map((what) => titled(what, of)))} not saved`);
  if (presses.length === 0) return [`${refusalWords(owner, false).what} not saved`];
  const one = ofOneChannel(presses);
  return one ? [one] : together(presses.map(({ doing, what }) => `${what} not ${doing}`), []);
}

function fieldsOf({ whats, named, owners = [] }: Unsaved): string {
  if (owners.filter((one) => one.of).length > 1) return listed(owners.flatMap(titlesOfOwner)).slice(0, -' not saved'.length);
  if (!named) return namesOf(whats);
  const [first = '', second = ''] = named;
  return named.length === 2 && channelIn(first) !== channelIn(second) ? `${first} not saved and ${second}` : namesOf(named);
}

function ofOneChannel(presses: Undone[]): string | null {
  const [one] = presses;
  const whats = together(
    presses.map(({ what = '' }) => what),
    []
  );
  const channel = channelIn(whats[0] ?? '');
  if (!one || presses.some(({ doing, what = '', named }) => !named || doing !== one.doing || channelIn(what) !== channel)) return null;
  return `${whats.includes(channel) ? channel : namesOf(whats)} not ${one.doing}`;
}

function reasonsByPart(unsaved: Unsaved): string | null {
  const { undone: presses = [] } = unsaved;
  const parts = presses.length > 0 ? presses.map(({ what = '' }) => what) : partsOf(unsaved);
  const each = presses.length > 0 ? presses.map(({ why = '' }) => why) : (eachOf(unsaved) ?? []);
  const names = parts.map((part) => part.slice(channelIn(part).length + 1));
  if (parts.length !== 2 || names.includes('') || each.includes('') || !each.some((why, i) => why.startsWith(`${names[i]}: `)) || !areOfOne(parts)) return null;
  return each.map((why, i) => (/^\w+/.exec(why)?.[0] === names[i] ? why : `${names[i]}: ${why}`)).join(', ');
}

const whysOf = (unsaved: Unsaved): string => reasonsByPart(unsaved) ?? unsaved.whys.join(', ');

export const unsavedText = (unsaved: Unsaved): string => (unsaved.whys.length > 0 ? `not saved: ${whysOf(unsaved)}` : 'not saved');

export const NAMES_THE_PRESS = /^not (\w+): /;

export const whyAlone = (err: unknown): string => (err instanceof Unknown ? err.why : messageOf(err).replace(NAMES_THE_PRESS, ''));

export function undone(doing: string, what: string | undefined, err: unknown, asks?: string, named: boolean | Titles = false, sent?: Sent): Unsaved {
  const of = typeof named === 'object' && { of: named };
  if (err instanceof Unknown) return { whats: [], whys: [err.why], alone: false, undone: [{ doing, what, tries: err.tries }], ...of };
  const why = messageOf(err);
  const [says = '', own = doing] = NAMES_THE_PRESS.exec(why) ?? [];
  return { whats: [], whys: [why.slice(says.length)], alone: false, undone: [{ doing: own, what, ...(asks && { asks }), ...(named && { named: true, why: why.slice(says.length) }), ...(sent && { sent }) }], ...of };
}

const ownLead = (title: string): string => title.replaceAll(': ', ':\u00a0');

export const apartAs = (unsaved: Unsaved, why: string, said?: string): Unsaved => ({ ...unsaved, undone: unsaved.undone?.map((one) => ({ ...one, apart: true, ...(said !== undefined && { said: ownLead(said) }), why })) });

export const hasApart = ({ undone: presses = [], beside }: Unsaved): boolean => beside !== undefined || presses.some(({ apart }) => apart);

export const goesBeside = (unsaved: Unsaved): boolean => unsaved.undone !== undefined || ownersIn(unsaved).every(({ of = {} }) => Object.keys(of).length > 0);

const pressesIn = (unsaved: Unsaved): Unsaved | null => (unsaved.undone ? { ...unsaved, beside: undefined } : null);

const fieldsIn = (unsaved: Unsaved): Beside | null => unsaved.beside ?? (unsaved.undone ? null : { fields: unsaved, after: 0 });

export function withBeside(now: Unsaved, next: Unsaved): Unsaved {
  const [before, after] = [pressesIn(now), pressesIn(next)];
  const [was, more] = [fieldsIn(now), fieldsIn(next)];
  const presses = after ? withMore(before, after) : before;
  const fields = more ? withMore(was?.fields ?? null, more.fields) : was?.fields;
  const place = was?.after ?? (before?.undone?.length ?? 0) + (more?.after ?? 0);
  return { ...(presses ?? { whats: [], whys: [], alone: false }), ...(fields && { beside: { fields, after: place } }) };
}

const isSave = ({ named, apart, asks, tries }: Undone): boolean => named === true && !apart && (asks ?? tries) === undefined;

function pressUnits({ undone: presses = [], whys, of }: Unsaved): Unsaved[] {
  const units: Unsaved[] = [];
  for (const press of presses) {
    const one: Unsaved = { whats: [], whys: press.why === undefined ? whys : [press.why], alone: false, undone: [{ ...press, apart: undefined }], ...(of && { of }) };
    const isOfSame = ({ undone: [other] = [] }: Unsaved) => other !== undefined && isSave(other) && other.doing === press.doing && channelIn(other.what ?? '') === channelIn(press.what ?? '');
    const at = isSave(press) ? units.findIndex(isOfSame) : -1;
    const same = units[at];
    if (same) units[at] = withMore(same, one);
    else units.push(one);
  }
  return units;
}

function unitText(unit: Unsaved): string {
  const [press] = unit.undone ?? [];
  const { text, what, lead } = refusalWords(unit, !press?.asks);
  const at = text.indexOf(': ');
  const title = press?.said ?? lead ?? (what ? `${what} not saved` : at < 0 ? text : text.slice(0, at));
  return at < 0 ? title : `${ownLead(title)}${text.slice(at)}`;
}

function saidApart(unsaved: Unsaved): string | null {
  if (!hasApart(unsaved)) return null;
  const { beside } = unsaved;
  const presses = pressUnits(unsaved);
  const units = beside ? [...presses.slice(0, beside.after), ...ownersIn(beside.fields), ...presses.slice(beside.after)] : presses;
  const texts = together(units.map(unitText), []);
  return texts.length > 1 ? texts.join('; ') : null;
}

const isNamedSave = ({ undone: presses = [] }: Unsaved): boolean => presses.every(({ named, asks, tries }) => named && !(asks ?? tries));

const reasonsText = (unsaved: Unsaved): string => (partsTold(unsaved) ?? { text: unsavedText(unsaved) }).text.slice('not saved: '.length);

function whysText(unsaved: Unsaved): string {
  const { owners, whys } = unsaved;
  if (!owners || !isNamedSave(unsaved)) return isNamedSave(unsaved) ? whysOf(unsaved) : whys.join(', ');
  const shared = together(owners.flatMap((one) => one.whys), []);
  return shared.length === 1 ? (shared[0] ?? '') : owners.map((one) => reasonsText(inPartOrder(one))).filter(Boolean).join('; ');
}

export function refusalWords(told: Unsaved, away: boolean): { text: string; what?: string; lead?: string } {
  const inOrder = inPartOrder(told);
  const unsaved = withTitles(inOrder);
  const presses = unsaved.undone ?? [];
  const named = away || (presses.length > 0 && presses.every((one) => one.named));
  const words = (own: boolean) =>
    together(
      presses.map(({ doing, what, asks, tries }) => tries ?? (asks ? `${asks}${own ? '' : ' group'}` : own && what ? `${what} not ${doing}` : `not ${doing}`)),
      []
    );
  const whys = whysText(inOrder);
  const notSaved = whys ? `not saved: ${whys}` : 'not saved';
  const apart = saidApart(told);
  if (apart) return { text: apart };
  const [only] = presses;
  if (only?.tries && only.said && only.said !== only.tries) return { text: `${only.tries}: ${whys}`, lead: only.said };
  if (presses.length === 0) return partsTold(inOrder) ?? { text: notSaved, what: fieldsOf(unsaved) };
  if (told.owners && isNamedSave(told)) return { text: `${words(false).join(' and ')}: ${whys}`, lead: listed(told.owners.flatMap(titlesOfOwner)) };
  const many = `${words(true).length} changes`;
  if (words(named).length > 2 && presses.some(({ asks, tries }) => asks ?? tries)) return { text: `${many}: ${whys}`, ...(named && { lead: many }) };
  if (words(named).length > 2) return { text: notSaved, what: 'changes' };
  return { text: `${words(false).join(' and ')}: ${whys}`, ...(named && { lead: ofOneChannel(presses) ?? words(true).join(' and ') }) };
}

function letGo(one: Owed | undefined): void {
  if (one?.whyOf !== undefined) one.untold?.(one.whyOf);
}

function pressOf(book: Book, press: number, by: number, n: number): Press {
  let sending: Part[] = [];
  const mine = (one: Owed | undefined): one is Owed => one !== undefined && one.press <= press;
  const settled = (field: string): Part | undefined => {
    const sent = sending.find((one) => one.field === field);
    if (!sent) return undefined;
    sending = sending.filter((one) => one !== sent);
    if (mine(book.owed.get(field))) book.owed.delete(field);
    return sent;
  };
  return {
    owes: (all, keeps = false) => {
      for (const [field, one] of book.owed) {
        if (keeps || !mine(one) || (one.by !== by && one.press !== press)) continue;
        letGo(one);
        book.owed.delete(field);
      }
      sending = all.filter((part) => (part.answers === undefined ? isOwed(part) : ends(part, book.owed.get(part.field))));
      for (const part of sending) {
        const now = book.owed.get(part.field);
        if (now && !mine(now)) continue;
        letGo(now);
        book.owed.set(part.field, { ...part, press, by: part.by ?? by, why: null, already: part.stored() });
      }
    },
    done: (field) => {
      const sent = settled(field);
      if (!sent) return;
      book.known.set(field, sent.value);
      book.refused.delete(field);
    },
    overRefused: (field, isOver) => {
      const one = book.owed.get(field);
      if (!mine(one) || one.why === null || book.refused.get(field)?.value !== one.value || !isOver(one.value)) return;
      letGo(one);
      book.owed.delete(field);
      book.refused.delete(field);
    },
    overtaken: (field) => {
      if (settled(field)) book.known.delete(field);
    },
    failed: (err, only) => {
      for (const { field, value } of sending) {
        if (only !== undefined && field !== only) continue;
        if (refusedForSure(err) && !leftUnwritten(err) && ![...book.refused.values()].some((one) => one.err === err)) book.refused.set(field, { value, err });
        if (!refusedForSure(err)) book.known.delete(field);
        const one = book.owed.get(field);
        if (one && one.whyOf !== n) letGo(one);
        if (one) Object.assign(one, { why: messageOf(err), whyOf: n });
      }
    },
    keeps: (field, err, asked) => {
      const one = book.owed.get(field);
      if (one && (one.why === null || one.why === asked)) one.why = messageOf(err);
    },
    unsent: (field, why) => {
      const one = book.owed.get(field);
      if (one?.why !== null || one.value !== sending.find((part) => part.field === field)?.value) return;
      const refused = book.refused.get(field);
      Object.assign(one, { why: refused?.value === one.value ? messageOf(refused.err) : why, unsent: true });
      book.known.delete(field);
    },
    gone: () => {
      for (const [field, one] of book.owed) if (mine(one) && (one.why === null || one.unsent)) book.owed.delete(field);
    }
  };
}

const endOfAll = (end: SavesEnd) => ({ end, endOf: () => end });

function settles(book: Book): { end: SavesEnd; endOf: (field: string) => SavesEnd } {
  if (!book.same()) return endOfAll('given up');
  const owed = [...book.owed.values()];
  const missing = owed.filter((one) => (book.known.has(one.field) ? book.known.get(one.field) !== one.value : !one.stored()));
  const left = missing.length > 0 ? missing : owed.filter((one) => one.already && !book.known.has(one.field));
  if (left.length === 0) return endOfAll('stored');
  const told: Unsaved = {
    whats: together(
      left.map((one) => one.what),
      []
    ),
    whys: together(
      left.flatMap((one) => one.why ?? []),
      []
    ),
    each: left.map((one) => one.why ?? ''),
    alone: book.presses === 1 && !left.some((one) => one.unsent)
  };
  const late = left.filter((one) => (one.isLate || one.mayLand) && one.why !== null);
  if (late.length > 0) told.late = { unsaved: { whats: late.map((one) => one.what), whys: together(late.flatMap((one) => (one.why !== null && one.whyLate ? one.whyLate(one.why) : (one.why ?? []))), []), alone: false }, isOut: () => late.some((one) => (one.isLate ? !one.stored() : one.mayLand?.())) };
  book.tell(told, Object.fromEntries(left.map((one) => [one.field, one.by])));
  const endOf = (of: Owed[]): SavesEnd => (of.length === 0 ? 'stored' : of.some((one) => one.why === LEFT_WORDS) ? 'given up' : 'not stored');
  return { end: endOf(left), endOf: (field) => endOf(left.filter((one) => one.field === field)) };
}

function close(key: string, book: Book) {
  books.delete(key);
  const { end, endOf } = settles(book);
  for (const hears of book.ends) hears(end, endOf);
}

export function savesOut(key: string): Promise<SavesEnd> | null {
  const book = books.get(key);
  return book ? new Promise((end) => book.ends.push(end)) : null;
}

export function fieldsOut(key: string): Promise<(field: string) => SavesEnd> | null {
  const book = books.get(key);
  return book ? new Promise((ended) => book.ends.push((_, endOf) => ended(endOf))) : null;
}

export async function saveInTurn<P>(
  key: string,
  tell: Tell,
  parts: Part[],
  by: number,
  go: (press: Press, waited: boolean, turn: Turn<P>) => Promise<void>,
  { holds, seen, pressed }: { holds?: () => P; seen?: () => Seen | Record<string, Seen>; pressed?: Pressed } = {}
): Promise<void> {
  const book = books.get(key) ?? { owed: new Map<string, Owed>(), known: new Map<string, string>(), refused: new Map<string, { value: string; err: unknown }>(), presses: 0, turns: 0, tell, same: sameAccount(), ends: [] };
  books.set(key, book);
  if (!book.same()) {
    book.owed.clear();
    book.known.clear();
    book.refused.clear();
    book.same = sameAccount();
  }
  const sends = book.turns === 0 || parts.some((part) => isOwed(part) || part.answers !== undefined);
  book.turns += 1;
  if (sends) book.presses += 1;
  if (sends) book.tell = tell;
  const press = book.turns;
  for (const part of parts) {
    const now = book.owed.get(part.field);
    if (now?.by !== by && (!isOwed(part) || (part.answers !== undefined && now && (now.why === null ? now.value !== part.value : !ends(part, now))))) continue;
    letGo(now);
    book.owed.set(part.field, { ...part, press, by, why: null, already: false });
  }
  if (sends) tell(null);
  let first = false;
  try {
    await inTurn<P>(
      key,
      async (waited, turn) => {
        first ||= !waited;
        await go(pressOf(book, press, by, turn.pressed.n), waited, turn);
      },
      false,
      { by, holds, seen, pressed }
    );
  } finally {
    if (first) close(key, book);
  }
}
