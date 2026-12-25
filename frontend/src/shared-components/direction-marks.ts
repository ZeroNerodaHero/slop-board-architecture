import { shortPieces } from './short-pieces.ts';

const MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const MARKS_MOST = 200;
const PIECE = /[^]{40,79}?(?=[\s!-~\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069])|[^]{80}|[^]+/gu;

export function markedPieces(text: string): string | string[] {
  if (text.length <= MARKS_MOST || (text.match(MARKS)?.length ?? 0) <= MARKS_MOST) return shortPieces(text);
  return text.match(PIECE) ?? text;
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
