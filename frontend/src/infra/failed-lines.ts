import { atom } from 'jotai';

import type { Attached } from '@/infra/chat-attach';
import { store } from '@/infra/store';

export interface FailedLine<Reply = unknown> extends Attached {
  turn: number;
  who: string;
  place: string;
  key: string;
  text: string;
  reply: Reply | null;
  after?: string | null;
}

export type BoxedLine = Pick<FailedLine, 'turn' | 'who' | 'place' | 'key' | 'after'>;

export const BOX_REST_MS = 700;

export const failedLinesAtom = atom<FailedLine[]>([]);

const renames: { from: string; to: string; turn: number }[] = [];
let turns = 0;

export const nextTurn = () => ++turns;

export function stillHolds(now: string, words: string): boolean {
  const [has, said] = [now.trim(), words.trim()];
  return said !== '' && (has.startsWith(said) || has.endsWith(said));
}

export function typedSince(now: string, words: string): string {
  if (!stillHolds(now, words)) return now;
  const [has, said] = [now.trim(), words.trim()];
  return has.startsWith(said) ? has.slice(said.length).trimStart() : has.slice(0, -said.length).trimEnd();
}

export function keepFailed(line: FailedLine) {
  let who = line.who;
  for (const one of renames) if (one.from === who && line.turn <= one.turn) who = one.to;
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
  const lines = store.get(failedLinesAtom);
  if (lines.some((line) => line.place === from))
    store.set(
      failedLinesAtom,
      lines.map((line) => (line.place === from ? { ...line, place: to } : line))
    );
}

export function renameFailed(from: string, to: string) {
  if (from === to) return;
  renames.push({ from, to, turn: turns });
  store.set(
    failedLinesAtom,
    store.get(failedLinesAtom).map((line) => (line.who === from ? { ...line, who: to } : line))
  );
}
