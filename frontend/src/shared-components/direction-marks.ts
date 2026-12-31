import { createElement, type ReactElement, useMemo } from 'react';

import { PARTS, signFace, signParts, type Signs, signsIn, steadySigns } from './about/sign-font.ts';
import { shortPieces } from './short-pieces.ts';

const MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const MARKS_MOST = 200;
const PIECE = /[^]{40,79}?(?=[\s!-~\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069])|[^]{80}|[^]+/gu;

export type Pieces = string | string[] | ReactElement;

export const useSigns = (text: string): Signs => useMemo(() => signsIn(text), [text]);

export function markedPieces(text: string, signs: Signs | null = steadySigns(text)): Pieces {
  return signs ? named(plainPieces(text), signs) : createElement(Standing, { text }, plainPieces(text));
}

export function signPieces(text: string, signs: Signs | null = steadySigns(text)): Pieces {
  return signs ? named(text, signs) : createElement(Standing, { text }, text);
}

function Standing({ text, children }: { text: string; children?: string | string[] }): Pieces {
  return named(children ?? text, useSigns(text));
}

function named(pieces: string | string[], signs: Signs): Pieces {
  const face = signFace(signs);
  if (!face) return pieces;
  return createElement('span', { className: face }, ...(signs === 'parts' ? parted([pieces].flat().join('')) : [pieces].flat()));
}

function parted(text: string): (string | ReactElement)[] {
  return signParts(text).map(({ text, face }) => (face ? createElement('span', { className: PARTS[face] }, text) : text));
}

function plainPieces(text: string): string | string[] {
  if (text.length <= MARKS_MOST || (text.match(MARKS)?.length ?? 0) <= MARKS_MOST) return shortPieces(text);
  return text.match(PIECE) ?? text;
}

export const hasMarks = (text: string): boolean => text.search(MARKS) >= 0;

export function openers(text: string): string {
  let open = 0;
  let lone = 0;
  for (const [mark] of text.matchAll(MARKS)) {
    if (/[\u2066-\u2068]/.test(mark)) open += 1;
    else if (mark === '\u2069' && open) open -= 1;
    else if (mark === '\u2069') lone += 1;
  }
  return '\u2066'.repeat(lone);
}

export function closers(text: string): string {
  const all = closersOf(text);
  const last = closersOf(text.slice(text.lastIndexOf('\n') + 1));
  return all.startsWith(last) ? all : all + last;
}

function closersOf(text: string): string {
  const open: string[] = [];
  for (const [mark] of text.matchAll(MARKS)) {
    if (/[\u202a\u202b\u202d\u202e]/.test(mark)) open.push('\u202c');
    else if (/[\u2066-\u2068]/.test(mark)) open.push('\u2069');
    else if (mark === '\u202c' && open.at(-1) === mark) open.pop();
    else if (mark === '\u2069' && open.includes(mark)) open.length = open.lastIndexOf(mark);
  }
  return open.reverse().join('');
}
