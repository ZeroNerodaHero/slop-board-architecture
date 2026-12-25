import { clustersOf } from './about/cheap-drawing.ts';
import { KEYCAP, letterOf, looseMark, withMark } from './about/drawing-cost.ts';

const WEBKIT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const LONG = 90;
const MOST = 120;
const LOOSE = 3;
const NEAT = WEBKIT ? 1 : 0.1;
const LETTER = WEBKIT ? 1 : 0;
const JOINED = LETTER / 10;
const TURNED = LETTER / 20;
const PIECE = 32;
const PIECE_MOST = 64;
const PHRASE = 40;
const ARMENIAN_FACE = -2;

const SOLID = /[\p{L}\p{N}]/u;
const ARMENIAN = /[\u0531-\u058f]/;
const TURNS = /(?=\p{L})[\u0590-\u08ff\ufb1d-\ufefc]/u;
const STANDS_FREE =
  /(?:(?![\0-\u00a0\u1807\u180a])\p{P}|[\u200c\u0621-\u0625\u0627\u0629\u062f-\u0632\u0648\u0671-\u0677\u0688-\u0699\u06c0\u06c3-\u06cb\u06cd\u06cf\u06d2\u06d3\u06d5\u06ee\u06ef\u0710\u0715-\u0719\u071e\u0728\u072a\u072c\u072f\u074d\u0759-\u075b\u076b\u076c\u0771\u0773\u0774\u0778\u0779\u0840\u0846\u0847\u0849\u0854\u0856-\u0858\u0867\u0869\u086a\u0870-\u0882\u088e\u08aa-\u08ae\u08b1\u08b2\u08b9])\p{M}{0,11}$/u;
const phrases = 'Segmenter' in Intl ? new Intl.Segmenter('th', { granularity: 'word' }) : null;

const alone: boolean[] = [];
const standsAlone = (code: number): boolean => {
  const { tile, closes, opens } = letterOf(String.fromCharCode(code));
  return tile && !closes && !opens;
};
const glues = (code: number): boolean => (code >= 0x2000 ? code === 0x200d || code === 0x2060 || code === 0xfeff || code === 0x202f : code === 0xa0);

function parts(code: number, next: number): boolean {
  if (code <= 0x20 || code === 0x0f0b || code === 0x1361 || code === 0x1680 || (code >= 0x2000 && code <= 0x200b && code !== 0x2007)) return true;
  if (code < 0x2e80) return false;
  if (code >= 0xd83c && code <= 0xd83e) return true;
  if (code > 0x9fff && (code < 0xac00 || code > 0xd7ff) && (code < 0xf900 || code > 0xfaff)) return false;
  return (alone[code] ??= standsAlone(code)) && !glues(next);
}

function longStretches(text: string): [from: number, to: number][] {
  const found: [number, number][] = [];
  let from = 0;
  let complex = false;
  for (let i = 0; i <= text.length; i += 1) {
    const code = i < text.length ? text.charCodeAt(i) : 0;
    if (code > 0x24f && (code < 0x2000 || code > 0x206f)) complex = true;
    if (!parts(code, text.charCodeAt(i + 1))) continue;
    if (complex && i - from >= LONG) found.push([from, i]);
    from = i + 1;
    complex = false;
  }
  return found;
}

function inWords(stretch: string): boolean {
  if (!phrases) return true;
  for (const { segment } of phrases.segment(stretch)) if (segment.length > PHRASE) return false;
  return true;
}

const turned = (one: string, other: string): boolean => one < '\u00a1' && TURNS.test(other);

function heavy(stretch: string): boolean {
  let sum = 0;
  let words = 0;
  let home = 0;
  let kind = '';
  let marks: readonly string[] = [];
  let before = '';
  let last = '';
  let face = 0;
  const add = (weight: number, worded: boolean) => {
    if (worded) words += weight;
    else sum += weight;
  };
  for (const c of stretch) {
    const letter = letterOf(c);
    const worded = letter.kind === 'worded' || letter.kind === 'lao';
    if (letter.mark) {
      if (looseMark(c, letter, home, before, marks)) sum += LOOSE;
      else if (letter.home > 0 ? !KEYCAP.test(before + c) : kind !== 'plain') add(NEAT, worded);
      marks = withMark(marks, c);
    } else {
      const next = ARMENIAN.test(c) ? ARMENIAN_FACE : letter.face || -1;
      if (last && next !== face && (kind !== 'plain' || letter.kind !== 'plain'))
        sum += turned(last, c) || turned(c, last) ? TURNED : SOLID.test(c) && SOLID.test(last) ? LOOSE * NEAT : NEAT;
      if (letter.kind === 'joined') sum += JOINED;
      else if (letter.face > 0 && letter.kind !== 'plain') add(LETTER, worded);
      marks = [];
      ({ home, kind } = letter);
      last = c;
      face = next;
    }
    before = letter.mark && before.length < 4 ? before + c : c;
    if (sum >= MOST) return true;
  }
  return sum + words >= MOST && !inWords(stretch);
}

function cut(stretch: string): string[] {
  const pieces: string[] = [];
  let piece = '';
  let plain = false;
  let last = '';
  for (const cluster of clustersOf(stretch)) {
    const own = cluster < '\u00a1';
    if (piece.length >= PIECE_MOST || (piece.length >= PIECE && (own !== plain || STANDS_FREE.test(last)))) {
      pieces.push(piece);
      piece = '';
    }
    piece += cluster;
    last = cluster;
    plain = own;
  }
  return [...pieces, piece];
}

export function shortPieces(text: string): string | string[] {
  if (text.length < LONG) return text;
  const pieces: string[] = [];
  let at = 0;
  for (const [from, to] of longStretches(text)) {
    const stretch = text.slice(from, to);
    if (!heavy(stretch)) continue;
    if (from > at) pieces.push(text.slice(at, from));
    pieces.push(...cut(stretch));
    at = to;
  }
  if (at === 0) return text;
  if (at < text.length) pieces.push(text.slice(at));
  return pieces;
}
