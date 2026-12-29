import { messageOf, refusedForSure } from '@/infra/api';
import { sameAccount } from '@/infra/atoms/auth-atoms';
import { inTurn } from '@/infra/in-turn';

export interface Unsaved {
  whats: string[];
  whys: string[];
  alone: boolean;
}

export type Tell = (unsaved: Unsaved | null) => void;

export interface Part {
  field: string;
  what: string;
  value: string;
  owed?: boolean;
  stored: () => boolean;
}

interface Owed extends Part {
  press: number;
  by: number;
  why: string | null;
  already: boolean;
}

interface Book {
  owed: Map<string, Owed>;
  known: Map<string, string>;
  presses: number;
  tell: Tell;
  same: () => boolean;
}

export interface Press {
  owes: (parts: Part[]) => void;
  done: (field: string) => void;
  failed: (err: unknown) => void;
  gone: () => void;
}

const books = new Map<string, Book>();

const isOwed = ({ owed = true }: Part): boolean => owed;

const together = (a: string[], b: string[]): string[] => [...new Set([...a, ...b])];

export const withMore = (now: Unsaved | null, next: Unsaved): Unsaved =>
  now ? { whats: together(now.whats, next.whats), whys: together(now.whys, next.whys), alone: false } : next;

export function namesOf(whats: string[]): string {
  const [first = '', second = ''] = whats;
  const group = `${first.split(' ')[0]} `;
  const alike = whats.every((what) => what.startsWith(group));
  if (whats.length > 2) return alike ? `${group}changes` : 'changes';
  return second ? `${first} and ${alike ? second.slice(group.length) : second}` : first;
}

export const unsavedText = ({ whys }: Unsaved): string => (whys.length > 0 ? `not saved: ${whys.join(', ')}` : 'not saved');

function pressOf(book: Book, press: number, by: number): Press {
  let sending: Part[] = [];
  const mine = (one: Owed | undefined): one is Owed => one !== undefined && one.press <= press;
  return {
    owes: (all) => {
      const parts = all.filter(isOwed);
      for (const [field, one] of book.owed) if (mine(one) && (one.by === by || one.press === press)) book.owed.delete(field);
      sending = parts;
      for (const part of parts) {
        const now = book.owed.get(part.field);
        if (!now || mine(now)) book.owed.set(part.field, { ...part, press, by, why: null, already: part.stored() });
      }
    },
    done: (field) => {
      const sent = sending.find((one) => one.field === field);
      if (!sent) return;
      sending = sending.filter((one) => one !== sent);
      book.known.set(field, sent.value);
      if (mine(book.owed.get(field))) book.owed.delete(field);
    },
    failed: (err) => {
      for (const { field } of sending) {
        if (!refusedForSure(err)) book.known.delete(field);
        const one = book.owed.get(field);
        if (one) one.why = messageOf(err);
      }
    },
    gone: () => {
      for (const [field, one] of book.owed) if (mine(one) && one.why === null) book.owed.delete(field);
    }
  };
}

function close(key: string, book: Book) {
  books.delete(key);
  if (!book.same()) return;
  const owed = [...book.owed.values()];
  const missing = owed.filter((one) => (book.known.has(one.field) ? book.known.get(one.field) !== one.value : !one.stored()));
  const left = missing.length > 0 ? missing : owed.filter((one) => one.already && !book.known.has(one.field));
  if (left.length === 0) return;
  book.tell({
    whats: together(
      left.map((one) => one.what),
      []
    ),
    whys: together(
      left.flatMap((one) => one.why ?? []),
      []
    ),
    alone: book.presses === 1
  });
}

export async function saveInTurn(key: string, tell: Tell, parts: Part[], by: number, go: (press: Press, waited: boolean) => Promise<void>): Promise<void> {
  const book = books.get(key) ?? { owed: new Map<string, Owed>(), known: new Map<string, string>(), presses: 0, tell, same: sameAccount() };
  books.set(key, book);
  if (!book.same()) {
    book.owed.clear();
    book.known.clear();
    book.same = sameAccount();
  }
  book.presses += 1;
  book.tell = tell;
  const press = book.presses;
  for (const part of parts) if (isOwed(part) || book.owed.get(part.field)?.by === by) book.owed.set(part.field, { ...part, press, by, why: null, already: false });
  tell(null);
  let first = false;
  try {
    await inTurn(
      key,
      (waited) => {
        first ||= !waited;
        return go(pressOf(book, press, by), waited);
      },
      false,
      { by }
    );
  } finally {
    if (first) close(key, book);
  }
}
