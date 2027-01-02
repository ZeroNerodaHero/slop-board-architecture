import { atom } from 'jotai';

import type { Attached } from '@/infra/chat-attach';
import { store } from '@/infra/store';

export interface Way {
  open: boolean;
  fixed: boolean;
}

export interface FailedLine<Reply = unknown> extends Attached {
  turn: number;
  who: string;
  place: string;
  uid?: string;
  key: string;
  text: string;
  reply: Reply | null;
  after?: string | null;
  way?: Way;
}

export type BoxedLine = Pick<FailedLine, 'turn' | 'who' | 'place' | 'uid' | 'key' | 'after' | 'way'>;

export const BOX_REST_MS = 700;

export const failedLinesAtom = atom<FailedLine[]>([]);

export interface Seat {
  who: string;
  place: string;
  uid?: string;
  turn: number;
}

export interface LeftVoice {
  blob: Blob;
  durationMs: number;
  peaks?: number[];
}

export const leftVoicesAtom = atom<(Seat & { voice: LeftVoice | null })[]>([]);

interface Move {
  from: string;
  to: string;
  turn: number;
}

const renames: Move[] = [];
const moves: Move[] = [];
let turns = 0;

export const nextTurn = () => ++turns;

interface Hold {
  turn: number;
  me?: () => string;
}

const holds = new Set<Hold>();
let tidiedAt = 0;

function ownRenames(): Set<Move> {
  const own = new Set<Move>();
  for (const { me } of holds) if (me) renames.reduceRight((name, one) => (one.to === name ? (own.add(one), one.from) : name), me());
  return own;
}

function dropSpent() {
  if ([...holds].some(({ turn }) => turn < tidiedAt)) return;
  const oldest = Math.min(tidiedAt, ...[...store.get(failedLinesAtom), ...store.get(leftVoicesAtom)].map(({ turn }) => turn));
  const own = ownRenames();
  for (const log of [renames, moves]) log.splice(0, log.length, ...log.filter((one) => one.turn >= oldest || own.has(one)));
}

export function tidyNames() {
  tidiedAt = nextTurn();
  dropSpent();
}

function note(log: Move[], from: string, to: string) {
  log.push({ from, to, turn: turns });
  if (holds.size === 0) tidyNames();
}

function letGo(hold: Hold) {
  if (holds.delete(hold)) dropSpent();
}

export function holdNames(me?: () => string): () => void {
  const hold = { turn: turns, me };
  holds.add(hold);
  return () => letGo(hold);
}

export function holdingNames<T>(work: () => Promise<T>): Promise<T> {
  return work().finally(holdNames());
}

export function stillHolds(now: string, words: string): boolean {
  const [has, said] = [now.trim(), words.trim()];
  return said !== '' && (has.startsWith(said) || has.endsWith(said));
}

export interface Span {
  start: number;
  end: number;
}

export type Replaced = false | 'gone' | 'swapped';

export function replacedBy(before: Replaced, was: string, now: string, words: string, took?: Span | null): Replaced {
  if (before === 'gone') return before;
  if (now.trim() === words.trim()) return false;
  if (!stillHolds(now, words)) return 'gone';
  if (before || !took || took.start === took.end) return before;
  const said = words.trim();
  const at = was.trim().startsWith(said) ? was.length - was.trimStart().length : was.trimEnd().length - said.length;
  return took.start < at + said.length && took.end > at && 'swapped';
}

export interface Edit {
  took: Span | null;
  left?: object;
  back?: object | null;
  was?: string;
}

export interface Marked {
  replaced: Replaced;
  marks: WeakMap<object, Replaced>;
}

export function markEdit(out: Marked, was: string, now: string, words: string, edit?: Edit) {
  if (edit?.left) out.marks.set(edit.left, out.replaced);
  out.replaced = edit?.back ? (out.marks.get(edit.back) ?? replacedBy(false, was, now, words)) : replacedBy(out.replaced, was, now, words, edit?.took);
}

export function typedSince(now: string, words: string): string {
  if (!stillHolds(now, words)) return now;
  const said = words.trim();
  const from = now.trimStart();
  return from.startsWith(said) ? from.slice(said.length).trimStart() : from.trimEnd().slice(0, -said.length);
}

function followed(name: string, turn: number, log: readonly Move[]): string {
  let now = name;
  for (const one of log) if (one.from === now && turn <= one.turn) now = one.to;
  return now;
}

export const nameNow = (name: string, turn: number): string => followed(name, turn, renames);
export const placeNow = (place: string, turn: number): string => followed(place, turn, moves);
export const firstName = (name: string): string => renames.reduceRight((now, one) => (one.to === now ? one.from : now), name);

export function takeSeat(who: string, place: string, uid?: string): Seat {
  const seat = { who, place, uid, turn: nextTurn() };
  holds.add(seat);
  return seat;
}

export const leaveSeat = (seat: Seat) => letGo(seat);

export const seatIs = (seat: Seat, who: string, place: string): boolean => followed(seat.who, seat.turn, renames) === who && followed(seat.place, seat.turn, moves) === place;

export function leaveVoice(seat: Seat): (clip: LeftVoice | null) => void {
  const waiting = { ...seat, voice: null };
  store.set(leftVoicesAtom, [...store.get(leftVoicesAtom), waiting]);
  return (clip) => {
    const voice = clip && { blob: clip.blob, durationMs: clip.durationMs, peaks: clip.peaks };
    store.set(
      leftVoicesAtom,
      store.get(leftVoicesAtom).flatMap((one) => (one !== waiting ? [one] : voice ? [{ ...one, voice }] : []))
    );
    if (!voice) dropSpent();
  };
}

export const voiceWaits = (who: string, place: string): boolean => store.get(leftVoicesAtom).some((seat) => seatIs(seat, who, place));

function lookAgain() {
  const left = store.get(leftVoicesAtom);
  if (left.length > 0) store.set(leftVoicesAtom, [...left]);
}

export function takeVoice(who: string, place: string): LeftVoice | null {
  const left = store.get(leftVoicesAtom);
  const one = left.find((seat) => seat.voice && seatIs(seat, who, place));
  if (!one) return null;
  store.set(
    leftVoicesAtom,
    left.filter((other) => other !== one)
  );
  return one.voice;
}

export function keepFailed(line: FailedLine) {
  const who = followed(line.who, line.turn, renames);
  store.set(failedLinesAtom, [...store.get(failedLinesAtom), { ...line, who }].sort((a, b) => a.turn - b.turn));
}

export function takeFailed(pick: (line: FailedLine) => boolean): FailedLine | null {
  const lines = store.get(failedLinesAtom);
  const line = lines.find(pick);
  if (!line) return null;
  store.set(
    failedLinesAtom,
    lines.filter((one) => one !== line)
  );
  return line;
}

export function moveFailed(from: string, to: string) {
  if (from === to) return;
  note(moves, from, to);
  lookAgain();
  const lines = store.get(failedLinesAtom);
  if (lines.some((line) => line.place === from))
    store.set(
      failedLinesAtom,
      lines.map((line) => (line.place === from ? { ...line, place: to } : line))
    );
}

export function placeKept(placeOf: (uid: string) => string | undefined) {
  const moved = <Kept extends { place: string; uid?: string }>(one: Kept): string | undefined => {
    const place = one.uid && placeOf(one.uid);
    return place && place !== one.place ? place : undefined;
  };
  for (const seat of store.get(leftVoicesAtom)) {
    const place = moved(seat);
    if (place) Object.assign(seat, { place, turn: nextTurn() });
  }
  lookAgain();
  const lines = store.get(failedLinesAtom);
  if (lines.some(moved)) store.set(failedLinesAtom, lines.map((line) => ({ ...line, place: moved(line) ?? line.place })));
}

export function renameFailed(from: string, to: string) {
  if (from === to) return;
  note(renames, from, to);
  lookAgain();
  store.set(
    failedLinesAtom,
    store.get(failedLinesAtom).map((line) => (line.who === from ? { ...line, who: to } : line))
  );
}
