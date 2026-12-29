export interface Typed<T> {
  now: T | null;
  was: T;
  held: boolean;
  unsure: boolean;
  out: { value: T } | null;
}

export type Alike<T> = (a: T, b: T) => boolean;

export const alikeWords: Alike<string> = (a, b) => a.trim() === b.trim();

export const untouched = <T>(stored: T): Typed<T> => ({ now: null, was: stored, held: false, unsure: false, out: null });

export const shownOf = <T>(typed: Typed<T>, stored: T): T => typed.now ?? stored;

const settled = <T>(typed: Typed<T>, alike: Alike<T>): Typed<T> =>
  typed.now !== null && typed.out === null && !typed.held && !typed.unsure && alike(typed.now, typed.was) ? { ...typed, now: null } : typed;

export const typedOn = <T>(typed: Typed<T>, stored: T, value: T, alike: Alike<T>): Typed<T> =>
  settled({ ...typed, now: value, was: typed.now === null ? stored : typed.was }, alike);

export const held = <T>(typed: Typed<T>): Typed<T> => ({ ...typed, held: true });

export const left = <T>(typed: Typed<T>, alike: Alike<T>): Typed<T> => settled({ ...typed, held: false }, alike);

export const sending = <T>(typed: Typed<T>, value: T): Typed<T> => ({ ...typed, out: { value } });

export const landed = <T>(typed: Typed<T>, sent: T, alike: Alike<T>): Typed<T> => settled({ ...typed, was: sent, unsure: false, out: null }, alike);

export const missed = <T>(typed: Typed<T>, refused: boolean, alike: Alike<T>): Typed<T> => settled({ ...typed, unsure: typed.unsure || !refused, out: null }, alike);

export const changedOf = <T>(typed: Typed<T>, stored: T, alike: Alike<T>): boolean =>
  typed.now !== null && (typed.unsure || (typed.out !== null && !alike(typed.now, typed.out.value)) || (!alike(typed.now, typed.was) && !alike(typed.now, stored)));

export const outdated = <T>(typed: Typed<T>, stored: T, alike: Alike<T>): boolean =>
  typed.now !== null && typed.out === null && !typed.unsure && alike(typed.now, typed.was) && !alike(typed.now, stored);
