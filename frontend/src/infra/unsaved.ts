import { LEFT_WORDS, messageOf, refusedForSure } from '@/infra/api';
import { onAccountLeft, onLeaving, sameAccount } from '@/infra/atoms/auth-atoms';
import { inTurn, leaveLines, linesEnded, type Pressed, type Seen, type Turn } from '@/infra/in-turn';
import { Unknown } from '@/infra/press';

export interface Unsaved {
  whats: string[];
  whys: string[];
  alone: boolean;
  undone?: Undone[];
}

export interface Undone {
  doing: string;
  what?: string;
  asks?: string;
  tries?: string;
  named?: boolean;
}

export type Tell = (unsaved: Unsaved | null) => void;

export interface Part {
  field: string;
  what: string;
  value: string;
  by?: number;
  owed?: boolean;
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
  presses: number;
  tell: Tell;
  same: () => boolean;
  ends: ((end: SavesEnd, endOf: (field: string) => SavesEnd) => void)[];
}

export type SavesEnd = 'stored' | 'not stored' | 'given up';

export interface Press {
  owes: (parts: Part[]) => void;
  done: (field: string) => void;
  overtaken: (field: string) => void;
  failed: (err: unknown, only?: string) => void;
  unsent: (field: string, why: string) => void;
  gone: () => void;
}

const books = new Map<string, Book>();

onAccountLeft(leaveLines);
onLeaving(linesEnded);

const isOwed = ({ owed = true }: Part): boolean => owed;

const together = (a: string[], b: string[]): string[] => [...new Set([...a, ...b])];

export function withMore(now: Unsaved | null, next: Unsaved): Unsaved {
  if (!now) return next;
  const undone = [...(now.undone ?? []), ...(next.undone ?? [])];
  return { whats: together(now.whats, next.whats), whys: together(now.whys, next.whys), alone: false, ...(undone.length > 0 && { undone }) };
}

export function namesOf(whats: string[]): string {
  const [first = '', second = ''] = whats;
  const group = `${first.split(' ')[0]} `;
  const alike = whats.every((what) => what.startsWith(group));
  if (whats.length > 2) return alike ? `${group}changes` : 'changes';
  return second ? `${first} and ${alike ? second.slice(group.length) : second}` : first;
}

export const unsavedText = ({ whys }: Unsaved): string => (whys.length > 0 ? `not saved: ${whys.join(', ')}` : 'not saved');

export const NAMES_THE_PRESS = /^not (\w+): /;

export const whyAlone = (err: unknown): string => (err instanceof Unknown ? err.why : messageOf(err).replace(NAMES_THE_PRESS, ''));

export function undone(doing: string, what: string | undefined, err: unknown, asks?: string, named = false): Unsaved {
  if (err instanceof Unknown) return { whats: [], whys: [err.why], alone: false, undone: [{ doing, what, tries: err.tries }] };
  const why = messageOf(err);
  const [says = '', own = doing] = NAMES_THE_PRESS.exec(why) ?? [];
  return { whats: [], whys: [why.slice(says.length)], alone: false, undone: [{ doing: own, what, ...(asks && { asks }), ...(named && { named }) }] };
}

export function refusalWords(unsaved: Unsaved, away: boolean): { text: string; what?: string; lead?: string } {
  const presses = unsaved.undone ?? [];
  const named = away || (presses.length > 0 && presses.every((one) => one.named));
  const words = (own: boolean) =>
    together(
      presses.map(({ doing, what, asks, tries }) => tries ?? (asks ? `${asks}${own ? '' : ' group'}` : own && what ? `${what} not ${doing}` : `not ${doing}`)),
      []
    );
  if (presses.length === 0) return { text: unsavedText(unsaved), what: namesOf(unsaved.whats) };
  const many = `${words(true).length} changes`;
  if (words(named).length > 2 && presses.some(({ asks, tries }) => asks ?? tries)) return { text: `${many}: ${unsaved.whys.join(', ')}`, ...(named && { lead: many }) };
  if (words(named).length > 2) return { text: unsavedText(unsaved), what: 'changes' };
  return { text: `${words(false).join(' and ')}: ${unsaved.whys.join(', ')}`, ...(named && { lead: words(true).join(' and ') }) };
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
    owes: (all) => {
      const parts = all.filter(isOwed);
      for (const [field, one] of book.owed) {
        if (!mine(one) || (one.by !== by && one.press !== press)) continue;
        letGo(one);
        book.owed.delete(field);
      }
      sending = parts;
      for (const part of parts) {
        const now = book.owed.get(part.field);
        if (now && !mine(now)) continue;
        letGo(now);
        book.owed.set(part.field, { ...part, press, by: part.by ?? by, why: null, already: part.stored() });
      }
    },
    done: (field) => {
      const sent = settled(field);
      if (sent) book.known.set(field, sent.value);
    },
    overtaken: (field) => {
      if (settled(field)) book.known.delete(field);
    },
    failed: (err, only) => {
      for (const { field } of sending) {
        if (only !== undefined && field !== only) continue;
        if (!refusedForSure(err)) book.known.delete(field);
        const one = book.owed.get(field);
        if (one && one.whyOf !== n) letGo(one);
        if (one) Object.assign(one, { why: messageOf(err), whyOf: n });
      }
    },
    unsent: (field, why) => {
      const one = book.owed.get(field);
      if (one?.why === null && one.value === sending.find((part) => part.field === field)?.value) Object.assign(one, { why, unsent: true });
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
  book.tell({
    whats: together(
      left.map((one) => one.what),
      []
    ),
    whys: together(
      left.flatMap((one) => one.why ?? []),
      []
    ),
    alone: book.presses === 1 && !left.some((one) => one.unsent)
  });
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
  const book = books.get(key) ?? { owed: new Map<string, Owed>(), known: new Map<string, string>(), presses: 0, tell, same: sameAccount(), ends: [] };
  books.set(key, book);
  if (!book.same()) {
    book.owed.clear();
    book.known.clear();
    book.same = sameAccount();
  }
  book.presses += 1;
  book.tell = tell;
  const press = book.presses;
  for (const part of parts) {
    const now = book.owed.get(part.field);
    if (!isOwed(part) && now?.by !== by) continue;
    letGo(now);
    book.owed.set(part.field, { ...part, press, by, why: null, already: false });
  }
  tell(null);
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
