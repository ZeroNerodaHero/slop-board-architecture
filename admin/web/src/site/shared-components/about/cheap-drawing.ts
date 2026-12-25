import { turnReader } from './directions.ts';
import { CHEAP_MOST, FONT, INLINE, JOINED_WIDER, KEYCAP, letterOf, lineBreaks, LINES, type Room, SLIM, strange, swapMs, TURN_MS } from './drawing-cost.ts';

const LINKS = '[\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca\\u1039\\u17d2\\u1a60\\u1b44\\ua9c0]';
const MARKS = '(?:[\\p{M}\\p{EMod}\\u0e33\\u0eb3\\u1160-\\u11ff\\uff9e\\uff9f\\u{e0020}-\\u{e007f}]|\\u200d[^]?){0,12}';
const CLUSTER = new RegExp(
  `(?:\\p{RI}{2}|[\\u0600-\\u0605\\u06dd\\u08e2]?[^])${MARKS}(?:(?<=${LINKS})\\p{L}${MARKS}){0,6}(?:(?<=\\u0644\\p{M}{0,3})[\\u0622\\u0623\\u0625\\u0627\\u0671-\\u0673\\u0675]${MARKS})?`,
  'gu'
);
const TAG_MS = 0.025;
const SLIM_TAG_MS = 0.06;
const STRANGER_MS = 0.018;
const STACK_MS = 0.02;

export const ELLIPSIS = '…';
export const TEXT_BREAK = '\u200b';

export function clustersOf(text: string): string[] {
  return text.match(CLUSTER) ?? [];
}

function letterMs(cluster: string, wide: number, deep: number): number {
  let ms = 0;
  for (const c of cluster) {
    const { kind, ems } = letterOf(c);
    const line = Math.min(1, ((kind === 'joined' ? ems * JOINED_WIDER : ems) * FONT) / wide);
    ms += (kind === 'plain' ? 1.2 : 3) + line * ((kind === 'plain' ? 2.5 : 15) + deep * 1.2);
  }
  return ms / 1_000;
}

function cutter({ wide, share, parts, pieces: piecesMost, rare }: Room) {
  const pieceLetters = Math.max(4, Math.min(40, Math.round(wide / 20)));
  const seen = new Set<string>();
  const reader = turnReader();
  let breaks = lineBreaks();
  let made = 0;
  let ms = 0;
  let rareMs = 0;
  let since = 0;
  let face = 0;
  const spent = () => ms > CHEAP_MOST * share || made > Math.min(parts, piecesMost) || rareMs > rare;
  const see = (c: string) => {
    if (seen.has(c)) return;
    seen.add(c);
    rareMs += letterOf(c).rare;
  };
  return {
    line: () => {
      since = 0;
      breaks = lineBreaks();
    },
    tag: (own: number) => {
      ms += wide < SLIM ? SLIM_TAG_MS : TAG_MS;
      made += own;
      return spent();
    },
    cut: (text: string, deep: number) => {
      const pieces: string[] = [];
      let piece = '';
      for (const cluster of clustersOf(text)) {
        ms += letterMs(cluster, wide, deep);
        const letters = [...cluster];
        letters.forEach(see);
        for (const c of letters) ms += reader.read(c) * TURN_MS;
        const { face: next, home } = letterOf(letters[0] ?? '');
        const strangers = KEYCAP.test(cluster) ? 0 : letters.filter((c) => strange(letterOf(c), home)).length;
        ms += strangers * STRANGER_MS + (letterOf(letters[0] ?? '').mark ? letters.length * STACK_MS : 0);
        if (next > 0) {
          if (face > 0 && next !== face) ms += swapMs(wide);
          face = next;
        }
        if (spent()) return { pieces: [...pieces, piece + ELLIPSIS], full: true };
        if (letters.map((c) => breaks(letterOf(c)))[0]) since = 0;
        if (since >= pieceLetters) {
          made += wide < SLIM ? INLINE : 1;
          pieces.push(piece);
          piece = '';
          since = 0;
        }
        piece += cluster;
        since += cluster.length + 4 * strangers;
      }
      return { pieces: [...pieces, piece], full: false };
    }
  };
}

export const cheapPieces = (text: string, room: Room): string[] => cutter(room).cut(text, 0).pieces;

export function drawCheaply(root: Element, room: Room, inText = false): void {
  const pen = cutter(room);
  let full = false;
  const walk = (el: Element, deep: number) => {
    for (const node of Array.from(el.childNodes)) {
      if (full) node.remove();
      else if (node.nodeType === Node.TEXT_NODE) {
        const done = pen.cut((node as Text).data, deep);
        full = done.full;
        if (!full && done.pieces.length < 2) continue;
        (node as Text).replaceWith(...done.pieces.flatMap((piece, i) => (i === 0 ? [piece] : inText ? [TEXT_BREAK + piece] : [document.createElement('wbr'), piece])));
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const line = LINES[node.nodeName.toLowerCase()];
        full = pen.tag(line ?? INLINE);
        if (full) {
          if (node.nodeName.toLowerCase() === 'br') (node as Element).replaceWith(ELLIPSIS);
          else (node as Element).replaceChildren(ELLIPSIS);
          continue;
        }
        if (line !== undefined) pen.line();
        walk(node as Element, deep + (line === undefined ? 1 : 0));
      }
    }
  };
  walk(root, 0);
}
