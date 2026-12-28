import { turnReader } from './directions.ts';
import { accentedRuns, CHAIN_LEAST, chainReader, CHEAP_MOST, FONT, heavyRuns, INLINE, isAccent, JOINED_WIDER, KEYCAP, letterOf, lineBreaks, LINES, onlyReaches, plainWeight, type Room, setsApart, SLIM, strange, swapMs, TURN_MS, type Weight } from './drawing-cost.ts';

const LINKS = '[\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca\\u1039\\u17d2\\u1a60\\u1b44\\ua9c0]';
const MARKS = '(?:[\\p{M}\\p{EMod}\\u0e33\\u0eb3\\u1160-\\u11ff\\uff9e\\uff9f\\u{e0020}-\\u{e007f}]|\\u200d[^]?){0,12}';
const CLUSTER = new RegExp(
  `(?:\\p{RI}{2}|[\\u0600-\\u0605\\u06dd\\u08e2]?[^])${MARKS}(?:(?<=${LINKS})\\p{L}${MARKS}){0,6}(?:(?<=\\u0644\\p{M}{0,3})[\\u0622\\u0623\\u0625\\u0627\\u0671-\\u0673\\u0675]${MARKS})?`,
  'gu'
);
const TAG_MS = 0.025;
const SLIM_TAG_MS = 0.06;
const STRANGER_MS = 0.018;
const FONTLESS_MS = 0.7;
const STACK_MS = 0.02;
const APART_LEAST = 8;
const TURNS_LEAST = 60;

export const ELLIPSIS = '…';
export const TEXT_BREAK = '\u200b';
const HALF_FLAG = /^\p{RI}(?!\p{RI})/u;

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

function cutter(weight: Weight, room: Room) {
  const { wide, share, parts, pieces: piecesMost, rare } = room;
  const heavy = heavyRuns(weight, room);
  const accented = accentedRuns(weight);
  const most = onlyReaches(weight, room) ? Infinity : CHEAP_MOST * share;
  const pieceLetters = Math.max(4, Math.min(40, Math.round(wide / 20)));
  const seen = new Set<string>();
  const reader = turnReader();
  let breaks = lineBreaks();
  let made = 0;
  let ms = 0;
  let rareMs = 0;
  let since = 0;
  let run = 0;
  let inRun = false;
  let dotted = false;
  const chain = chainReader();
  let apart = 0;
  let turned = 0;
  let before: string | undefined;
  let face = 0;
  const spent = () => ms > most || made > Math.min(parts, piecesMost) || rareMs > rare;
  const see = (c: string) => {
    if (seen.has(c)) return;
    seen.add(c);
    rareMs += letterOf(c).rare;
  };
  const endRun = () => {
    if (inRun) run += 1;
    inRun = false;
  };
  const cutHere = () => {
    since = 0;
    apart = 0;
    turned = 0;
    chain.end();
  };
  const line = () => {
    endRun();
    cutHere();
    before = undefined;
    breaks = lineBreaks();
  };
  const startsRun = (c: string) => {
    const letter = letterOf(c);
    const starts = breaks(letter);
    if (starts) endRun();
    inRun ||= !letter.gap;
    return starts;
  };
  return {
    line,
    tag: (own: number) => {
      ms += wide < SLIM ? SLIM_TAG_MS : TAG_MS;
      made += own;
      return spent();
    },
    cut: (text: string, deep: number) => {
      const pieces: string[] = [];
      const firm = new Set<number>();
      let piece = '';
      for (const cluster of clustersOf(text)) {
        ms += letterMs(cluster, wide, deep);
        const letters = [...cluster];
        letters.forEach(see);
        const turns = letters.reduce((sum, c) => sum + reader.read(c), 0);
        ms += turns * TURN_MS;
        const base = letterOf(letters[0] ?? '');
        const { face: next, gap, space } = base;
        const parted = letters.map(startsRun)[0];
        const strangers = KEYCAP.test(cluster) ? 0 : letters.filter((c) => strange(c, letterOf(c), base) && (accented.has(run) || !isAccent(letterOf(c), base))).length;
        ms += letters.filter((c) => letterOf(c).fontless).length * FONTLESS_MS;
        ms += strangers * STRANGER_MS + (base.mark ? letters.length * STACK_MS : 0);
        if (next > 0) {
          if (face > 0 && next !== face) ms += swapMs(wide);
          face = next;
        }
        if (spent()) return { pieces: [...pieces, piece + ELLIPSIS], full: true, firm };
        const long = parted && (chain.letters() >= CHAIN_LEAST || apart >= APART_LEAST || turned >= TURNS_LEAST);
        if (parted) since = 0;
        const dot = gap && !space;
        const may = gap ? dot && dotted : heavy.has(run);
        dotted = dot;
        if (long || (may && since >= pieceLetters)) {
          made += wide < SLIM ? INLINE : 1;
          pieces.push(piece);
          if (long) firm.add(pieces.length);
          piece = '';
          cutHere();
        }
        const [first = ''] = letters;
        chain.read(first, letterOf(first));
        if (setsApart(first, before)) apart += 1;
        if (!gap) before = first;
        piece += cluster;
        turned += turns;
        since += cluster.length + strangers;
      }
      return { pieces: [...pieces, piece], full: false, firm };
    }
  };
}

export function cheapPieces(text: string, room: Room): string[] {
  const pen = cutter(plainWeight(text), room);
  const all: string[] = [];
  let open = '';
  for (const line of text.split('\n')) {
    const { pieces, full } = pen.cut(line, 0);
    all.push(open + pieces[0]!, ...pieces.slice(1));
    if (full) return all;
    open = `${all.pop()!}\n`;
    pen.line();
  }
  return [...all, open.slice(0, -1)];
}

export function drawCheaply(root: Element, weight: Weight, room: Room, inText = false): void {
  const pen = cutter(weight, room);
  let full = false;
  const walk = (el: Element, deep: number) => {
    for (const node of Array.from(el.childNodes)) {
      if (full) node.remove();
      else if (node.nodeType === Node.TEXT_NODE) {
        const done = pen.cut((node as Text).data, deep);
        full = done.full;
        if (!full && done.pieces.length < 2) continue;
        (node as Text).replaceWith(...done.pieces.flatMap((piece, i) => (i === 0 ? [piece] : (inText && !done.firm.has(i)) || HALF_FLAG.test(piece) ? [TEXT_BREAK + piece] : [document.createElement('wbr'), piece])));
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
        if (line !== undefined) pen.line();
      }
    }
  };
  walk(root, 0);
}
