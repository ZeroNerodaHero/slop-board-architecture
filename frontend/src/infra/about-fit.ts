import { type AboutBlock, across, biggest, gapFor, hMax, NEAREST, padOf, rescaled, type Round, type Rows, rowsMax, sizeIn } from './about-blocks.ts';
import { BREAKS_AFTER, FULL_WIDTH, HEAVIER, NEVER_FIRST, plainLetter, plainSpace, SPACE } from './about-letters.ts';

export type Taller = ReadonlyMap<string, number>;

export const NONE_TALLER: Taller = new Map();

export function drawnOf(saved: AboutBlock[], cols: number, taller: Taller): AboutBlock[] {
  if (taller.size === 0) return saved;
  let grew = false;
  const drawn = saved.map((b) => {
    const want = taller.get(b.id) ?? 0;
    if (want <= b.h) return b;
    const h = Math.min(want, biggest(saved, b, cols).h);
    if (h <= b.h) return b;
    grew = true;
    return { ...b, h };
  });
  return grew ? drawn : saved;
}

export function asSaved(taller: Taller, id: string): Taller {
  return taller.has(id) ? new Map([...taller].filter(([key]) => key !== id)) : taller;
}

export function sameTaller(a: Taller, b: Taller): boolean {
  return a.size === b.size && [...a].every(([id, h]) => b.get(id) === h);
}

export function sameLayout(a: readonly AboutBlock[], b: readonly AboutBlock[]): boolean {
  const same = (x: AboutBlock, y: AboutBlock | undefined) => y?.id === x.id && y.col === x.col && y.row === x.row && y.w === x.w && y.h === x.h;
  return a === b || (a.length === b.length && a.every((x, i) => same(x, b[i])));
}

export function clips(b: Pick<AboutBlock, 'kind' | 'fill'>): boolean {
  return b.fill === 'accent' || b.fill === 'image' || b.kind === 'panel' || b.kind === 'schedule';
}

export function growsHereOnly(b: Pick<AboutBlock, 'kind' | 'fill'>): boolean {
  return b.kind === 'heading' && (b.fill === 'accent' || b.fill === 'image');
}

export function savedHeight(b: AboutBlock, shown: number, asked: number): number {
  return growsHereOnly(b) && asked <= shown ? Math.max(1, b.h - (shown - asked)) : asked;
}

export function split(taller: Taller, mine: ReadonlySet<string>): { saved: Taller; drawn: Taller } {
  const all = [...taller];
  return { saved: new Map(all.filter(([id]) => mine.has(id))), drawn: new Map(all.filter(([id]) => !mine.has(id))) };
}

export function onlyMoves(part: Partial<AboutBlock>): boolean {
  return Object.keys(part).every((key) => key === 'col' || key === 'row');
}

const ROUNDS: Round[] = [
  { w: Math.round, h: Math.round },
  { w: Math.round, h: Math.floor },
  { w: Math.floor, h: Math.floor }
];

function whole(list: AboutBlock[], from: number, to: number, round: Round, { rows, roomy, inPlace }: (typeof FITS)[number]): AboutBlock[] | null {
  const blocks = rescaled(list, from, to, round, roomy, rows);
  const at = new Map(blocks.map((b) => [b.id, b]));
  const cols = across(list, from, to, round, rows);
  const kept = list.every((b) => {
    const now = at.get(b.id);
    const { h } = sizeIn(b, from, to, round);
    const place = cols.get(b.id);
    return now !== undefined && now.w === place?.w && now.h === h && (!inPlace || now.col === place.col);
  });
  return kept ? blocks : null;
}

const FITS: { rows: Rows; roomy: boolean; inPlace: boolean }[] = [
  { rows: 'readable', roomy: true, inPlace: true },
  { rows: 'readable', roomy: false, inPlace: true },
  { rows: 'loose', roomy: false, inPlace: true },
  { rows: 'readable', roomy: false, inPlace: false },
  { rows: 'loose', roomy: false, inPlace: false },
  { rows: 'tight', roomy: false, inPlace: true },
  { rows: 'tight', roomy: false, inPlace: false }
];

const TITLED: typeof FITS = FITS.filter((fit) => fit.rows === 'readable' && fit.inPlace).map((fit) => ({ ...fit, rows: 'titled' }));

const CELL_PX = 71.5;
const LEAST_CELL_PX = 67;
const WIDEST_CELL_PX = 135.4;
const CELL_STEPS = 64;
const TEXT_SIZES = [1, 1.25];
const EDGE_PX = 2;
const PAD_PX = 12;
const leastPad = (b: AboutBlock) => Math.min(4, Math.max(0, padOf(b.pad) - 4));
const LEAST_ROOM_PX = 8;
const FEW_LETTERS = 10.5;
const AT_LEAST_WIDE = 0.99;
const FEW_LARGE = 3;
const LARGE_WIDE = 0.95;
type Margins = { mostWide: number; cutWide: number; surely: number; mostTall: number };
const GUESSED: Margins = { mostWide: 1.07, cutWide: 1.04, surely: 0.96, mostTall: 1.02 };
const FEW_GUESSED: Margins = { ...GUESSED, surely: 0.8 };
const MEASURED: Margins = { mostWide: 1.02, cutWide: 1.01, surely: 0.98, mostTall: 1.005 };
const FEW_MEASURED = 7;
const SANS_WIDTHS: Record<string, number> = Object.fromEntries(
  '‘.2 ’.2 ‚.2 “.37 ”.37 „.37 ·.2 —.91 £.61 €.73 ©.83 ®.64 ™.89 «.53 ».54 ‹.33 ›.33 ¡.21 ¿.56 °.4 ×.5 ÷.54 ½.8 ¼.73 ¾.78 ².35 ³.33 ß.59 æ.92 Æ.97 œ.96 Œ1.09 ø.57 Ø.74 đ.59 Đ.69 ł.27 Ł.58 ı.24 ð.57 Ð.69 þ.59 Þ.62 ħ.58 Ħ.71 ŋ.58 Ŋ.74'.split(' ').map((known) => [known.charAt(0), Number(known.slice(1))])
);
const GUESSED_LETTER = new RegExp(`[^\\t-\\r -~\\u00a0\\u00c0-\\u017f\\u0218-\\u021b–…•${Object.keys(SANS_WIDTHS).join('')}]`);
const widthOf = (letter: string, font: AboutBlock['font']) => (font === 'serif' || font === 'mono' ? undefined : SANS_WIDTHS[letter]) ?? plainLetter(letter, font);
const SMALL = 8;
const FACE_PX = 72;
type Type = { px: number; line: number; heavy?: boolean };
const PLAIN: Type = { px: 14, line: 22.75 };
const HEADING: Type = { px: 24, line: 30, heavy: true };
const PANEL: Type = { px: 14, line: 20, heavy: true };
const LARGE_PANEL: Type = { px: 18, line: 23, heavy: true };
const QUOTED: Type = { px: 16.3, line: 24 };
const SIGNED: Type = { px: 12, line: 16 };
const QUOTE_INDENT_PX = 14;
const BUTTON_PX = 36;
const HEADING_LINES = 2;
const HEADING_LETTERS = 500;
const MOST_LINES = 60;
const MOST_GROWTH = 2;
const MORE_ROWS = [Infinity, 12, 9, 7, 6, 5, 4, 3, 2, 1, 0];
type Word = { px: number; letters: number; letter: number; line: number; space: number };
type Line = { words: Word[]; line: number; indent: number; gap: number; after: number };

const SIZES: Record<string, number> = { xs: 0.75, sm: 0.875, lg: 1.25, xl: 1.5, '2xl': 2 };
const HEADS = new Set(['h2', 'h3']);
const INDENTS: Record<string, number> = { ul: 20, ol: 20, blockquote: 14 };
const PARTS_GAP_PX = 6;
const MOST_PX = 128;
const MOST_DEEP = 32;
const BREAKS = /\r\n|[\r\n]/;
const DRAWN_BREAKS = /\r\n|[\r\n\u2028\u2029]/;

function put(line: Line, text: string, { px, line: tall, heavy }: Type, font: AboutBlock['font']): void {
  const em = px * (heavy ? HEAVIER[font === 'serif' ? 'serif' : 'sans'] : 1);
  let space = line.after;
  let last = line.words.at(-1);
  let open = last !== undefined && space === 0;
  let before = '';
  for (const c of text) {
    if (c === ' ' || SPACE.test(c)) {
      space = plainSpace(font) * em;
      open = false;
    } else {
      const wide = before === '\u200d' ? 0 : widthOf(c, font) * em;
      const full = c >= '\u1100' && FULL_WIDTH.test(c);
      if (last && ((open && !full) || wide === 0 || NEVER_FIRST.test(c))) {
        last.px += wide;
        last.letters += wide > 0 ? 1 : 0;
        last.letter = Math.max(last.letter, wide);
        last.line = Math.max(last.line, tall);
      } else {
        last = { px: wide, letters: 1, letter: wide, line: tall, space };
        line.words.push(last);
      }
      open = !full && !BREAKS_AFTER.test(c);
      space = 0;
    }
    before = c;
  }
  line.after = space;
}

function plainLines(text: string, type: Type, font: AboutBlock['font']): Line[] {
  return text.split(DRAWN_BREAKS).map((part) => {
    const line = { words: [], line: type.line, indent: 0, gap: 0, after: 0 };
    put(line, part, { ...type, line: 0 }, font);
    return line;
  });
}

function startOf(line: string): [kind: string, words: string] {
  const start = /^#{1,6}(?= )/.exec(line)?.[0] ?? /^(?:>|[-*+] |\d{1,3}[.)] )/.exec(line)?.[0] ?? '';
  const words = line.slice(start.length).trim();
  if (start === '' || words === '') return ['p', line];
  if (start.startsWith('#')) return [start.length <= 2 ? 'h2' : 'h3', words];
  return [start === '>' ? 'blockquote' : /\d/.test(start) ? 'ol' : 'ul', words];
}

function closings(words: string): Map<number, number> {
  const ends = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < words.length; i += 1) {
    if (words[i] === '\\') i += 1;
    else if (words[i] === '{') open.push(i);
    else if (words[i] === '}' && open.length > 0) ends.set(open.pop()!, i);
  }
  return ends;
}

function linkAt(words: string, at: number, last: number): [label: string, end: number] | null {
  let close = at + 1;
  while (close < last && words[close] !== '[' && words[close] !== ']') close += 1;
  if (words[close] !== ']' || words[close + 1] !== '(') return null;
  let end = close + 2;
  while (end < last && !/[()\s]/.test(words[end]!)) end += 1;
  return end < last && words[end] === ')' ? [words.slice(at + 1, close), end] : null;
}

type Span = { text: string; size: number; heavy: boolean };

function spansOf(words: string, px: number): Span[] {
  const spans: Span[] = [];
  const heavyEnd = words.lastIndexOf('**');
  let heavy = false;
  const ends = closings(words);
  const open: { end: number; size: number }[] = [];
  let text = '';
  const flush = () => {
    if (text !== '') spans.push({ text, size: open.at(-1)?.size ?? 1, heavy });
    text = '';
  };
  for (let i = 0; i < words.length; i += 1) {
    const c = words[i]!;
    const next = words[i + 1];
    if (c === '\\' && next !== undefined && /[!-/:-@[-`{-~]/.test(next)) {
      text += next;
      i += 1;
    } else if (c === '{' && ends.has(i) && open.length < MOST_DEEP) {
      const size = /^(?:xs|sm|lg|xl|2xl)(?=\|)/.exec(words.slice(i + 1, i + 5))?.[0];
      if (size) {
        flush();
        open.push({ end: ends.get(i)!, size: Math.min(MOST_PX / px, (open.at(-1)?.size ?? 1) * SIZES[size]!) });
        i += size.length + 1;
      } else text += c;
    } else if (c === '}' && open.at(-1)?.end === i) {
      flush();
      open.pop();
    } else if (c === '[') {
      const link = linkAt(words, i, open.at(-1)?.end ?? words.length);
      text += link ? link[0] : c;
      if (link) i = link[1];
    } else if (c === '*' && next === c && (heavy || i < heavyEnd)) {
      flush();
      heavy = !heavy;
      i += 1;
    } else if ((c === '~' || c === '_') && next === c) i += 1;
    else if (c !== '*') text += c;
  }
  flush();
  return spans;
}

function markedLines(md: string, base: Type, font: AboutBlock['font']): Line[] {
  const lines: Line[] = [];
  let part = '';
  for (const raw of md.split(BREAKS)) {
    const [kind, words] = startOf(raw.trim());
    if (words === '') {
      part = '';
      continue;
    }
    const type = HEADS.has(kind) ? { ...base, heavy: true } : base;
    const start = (gap: number) => {
      const line: Line = { words: [], line: type.line, indent: INDENTS[kind] ?? 0, gap, after: 0 };
      lines.push(line);
      return line;
    };
    let line = start(lines.length > 0 && (kind !== part || HEADS.has(kind)) ? PARTS_GAP_PX : 0);
    part = kind;
    for (const { text, size, heavy } of spansOf(words, type.px))
      text.split(DRAWN_BREAKS).forEach((drawn, i) => {
        if (i > 0) line = start(0);
        put(line, drawn, { px: type.px * size, line: base === QUOTED ? 0 : type.line * size, heavy: heavy || type.heavy }, font);
      });
  }
  return lines;
}

const read = new WeakMap<AboutBlock, Map<string, Line[]>>();

function readOnce(b: AboutBlock, key: string, lines: () => Line[]): Line[] {
  const known = read.get(b) ?? new Map<string, Line[]>();
  read.set(b, known);
  const list = known.get(key) ?? lines();
  known.set(key, list);
  return list;
}

const linesOf = (b: AboutBlock) => readOnce(b, 'md', () => markedLines(b.md ?? '', b.kind === 'quote' ? QUOTED : PLAIN, b.font));

const wordsIn = new WeakMap<Line[], number>();

const widestLetter = new WeakMap<Line[], number>();

function widestIn(lines: Line[]): number {
  const widest = widestLetter.get(lines) ?? lines.reduce((most, line) => line.words.reduce((wide, word) => Math.max(wide, word.letter), most), 1);
  widestLetter.set(lines, widest);
  return widest;
}

function tallOf(lines: Line[], wide: number): number {
  let tall = 0;
  let count = 0;
  let seen = 0;
  const all = wordsIn.get(lines) ?? lines.reduce((sum, line) => sum + line.words.length + 1, 0);
  wordsIn.set(lines, all);
  for (const { words, line, indent, gap } of lines) {
    const room = Math.max(LEAST_ROOM_PX, wide - indent);
    let used = 0;
    let high = line;
    tall += gap;
    seen += 1;
    for (const word of words) {
      seen += 1;
      if (used > 0 && used + word.space + word.px > room) {
        tall += high;
        count += 1;
        high = line;
        used = 0;
      }
      used += word.px + (used > 0 ? word.space : 0);
      high = Math.max(high, word.line);
      const middling = word.px / word.letters;
      while (used > room) {
        tall += high;
        count += 1;
        used -= Math.max(middling * Math.max(1, Math.floor(room / word.letter)), room - middling / 2);
      }
      if (count >= MOST_LINES) return (tall * all) / seen;
    }
    tall += high;
    count += 1;
    if (count >= MOST_LINES) return (tall * all) / seen;
  }
  return tall;
}

const guessed = new WeakMap<AboutBlock, boolean>();

const largeTitled = (b: AboutBlock) => b.kind === 'panel' && (b.fill === 'accent' || b.fill === 'image');

function marginsIn(b: AboutBlock, room: number): Margins {
  if (b.kind === 'heading') return GUESSED;
  const known = guessed.get(b) ?? (b.font === 'serif' || b.font === 'mono' || (largeTitled(b) && b.title !== '') || [b.title, b.sub, b.md, ...(b.days ?? [])].some((text) => text && GUESSED_LETTER.test(text)));
  guessed.set(b, known);
  const letters = room / widestIn(linesOf(b));
  if (!known && letters >= FEW_MEASURED) return MEASURED;
  return letters < FEW_LETTERS ? FEW_GUESSED : GUESSED;
}

type View = { cell: number; text: number; part: number };

const pitchOf = (cols: number, cell: number) => (cell * SMALL - gapFor(SMALL) + gapFor(cols)) / cols;
const roomOf = (b: AboutBlock, w: number, cols: number, { cell, text }: View) => (w * pitchOf(cols, cell) - gapFor(cols) - EDGE_PX - 2 * padOf(b.pad)) / text - (b.kind === 'heading' ? FACE_PX : 0);

function wordsTall(b: AboutBlock, room: number): number | null {
  const pad = 2 * padOf(b.pad);
  const plain = (part: string, text: string | undefined, type: Type) => (text ? tallOf(readOnce(b, part, () => plainLines(text, type, b.font)), room) : 0);
  if (b.kind === 'heading') return Math.max(FACE_PX, Math.min(plain('title', b.title && b.title.slice(0, HEADING_LETTERS), HEADING), HEADING_LINES * HEADING.line) + plain('sub', b.sub, PLAIN)) + (b.fill === 'accent' || b.fill === 'image' ? pad : 0);
  if (b.kind === 'text') return tallOf(linesOf(b), room);
  if (b.kind === 'quote') return tallOf(linesOf(b), room - QUOTE_INDENT_PX) + (b.sub ? PARTS_GAP_PX + plain('sub', `— ${b.sub}`, SIGNED) : 0);
  if (b.kind === 'schedule') return 2 * PLAIN.line + Math.max(0, ...(b.days ?? []).map((day, i) => plain(`day ${i}`, day, PLAIN)));
  if (b.kind !== 'panel' || b.file !== 0) return null;
  const large = largeTitled(b);
  return plain('title', large ? b.title.toUpperCase() : b.title, large ? LARGE_PANEL : PANEL) + tallOf(linesOf(b), room) + (b.label ? BUTTON_PX : 0);
}

const inRows = (px: number, cols: number, cell: number) => (px + gapFor(cols)) / pitchOf(cols, cell);

function rowsOfWords(b: AboutBlock, w: number, cols: number, view: View): number {
  const room = roomOf(b, w, cols, view);
  const large = b.kind !== 'heading' && room < FEW_LARGE * widestIn(linesOf(b));
  const px = wordsTall(b, room * (large ? LARGE_WIDE : AT_LEAST_WIDE));
  return px === null ? 0 : inRows(px * view.text * view.part * marginsIn(b, room).mostTall + 2 * leastPad(b), cols, view.cell);
}

function shownIn(b: AboutBlock, rows: number, cols: number, text: number): View[] {
  const viewAt = (step: number): View => {
    const cell = LEAST_CELL_PX + ((WIDEST_CELL_PX - LEAST_CELL_PX) * step) / CELL_STEPS;
    const room = roomOf(b, b.w, cols, { cell, text, part: 1 });
    const { mostWide, cutWide, surely } = marginsIn(b, room);
    const shown = rows * pitchOf(cols, cell) - gapFor(cols) - 2 * leastPad(b);
    if ((wordsTall(b, room * mostWide) ?? 0) * text * surely <= shown) return { cell, text, part: 1 };
    return { cell, text, part: Math.min(1, Math.max(0, shown / ((wordsTall(b, room * cutWide) ?? 0) * text))) };
  };
  let [cut, whole] = [-1, CELL_STEPS];
  let first = viewAt(whole);
  while (first.part === 1 && whole - cut > 1) {
    const step = Math.floor((whole + cut) / 2);
    const view = viewAt(step);
    if (view.part === 1) [whole, first] = [step, view];
    else cut = step;
  }
  return [first, ...Array.from({ length: whole }, (_, step) => viewAt(step))];
}

type Sized = { b: AboutBlock; w: number; h: number };

function widened(line: Sized[], to: number, need: (b: AboutBlock, w: number) => number): Sized[] {
  const now = line.map((s) => ({ ...s, h: Math.max(s.h, need(s.b, s.w)) }));
  for (let spare = to - now.reduce((sum, s) => sum + s.w, 0); spare > 0; spare -= 1) {
    const short = now.filter((s, i) => s.h > line[i]!.h && need(s.b, s.w + 1) > 0).sort((x, y) => y.h - x.h)[0];
    if (!short) break;
    short.w += 1;
    short.h = Math.max(line[now.indexOf(short)]!.h, need(short.b, short.w));
  }
  return now;
}

function filled(line: Sized[], to: number): void {
  const stretch = line.filter((s) => s.b.kind !== 'image');
  if (stretch.length === 0) return;
  for (let spare = to - line.reduce((sum, s) => sum + s.w, 0); spare > 0; spare -= 1) stretch.reduce((x, y) => (y.w / y.b.w < x.w / x.b.w ? y : x)).w += 1;
}

function least<T>(list: T[], score: (item: T) => number[]): T {
  const scored = list.map((item) => ({ item, at: score(item) }));
  return scored.reduce((x, y) => ((y.at.map((n, i) => n - x.at[i]!).find((n) => n !== 0) ?? 0) <= 0 ? y : x)).item;
}

type Need = (b: AboutBlock, w: number) => number;

function linesOfRow(row: Sized[], to: number, full: boolean, need: Need, keeps: Need): Sized[][] {
  const wide = (list: Sized[]) => list.reduce((sum, s) => sum + s.w, 0);
  const laid = (list: Sized[]) => {
    const line = widened(list, to, need);
    if (full) filled(line, to);
    return line;
  };
  const base = new Map(row.map((s) => [s.b, s.h]));
  const split = (list: Sized[], n: number): Sized[][][] => {
    if (n === 1) return wide(list) <= to ? [[list]] : [];
    return list.slice(1).flatMap((_, i) => {
      const line = list.slice(0, i + 1);
      return wide(line) <= to ? split(list.slice(i + 1), n - 1).map((rest) => [line, ...rest]) : [];
    });
  };
  for (let n = 2; n < row.length; n += 1) {
    const ways = split(row, n);
    if (ways.length === 0) continue;
    const tall = (line: Sized[]) => Math.max(...line.map((s) => s.h));
    const rows = (lines: Sized[][]) => lines.reduce((sum, line) => sum + tall(line), 0);
    const grown = (lines: Sized[][]) => lines.flat().reduce((sum, s) => sum + s.h - base.get(s.b)!, 0);
    const worded = (lines: Sized[][]) => wide(lines.flat().filter((s) => s.h > base.get(s.b)!));
    const uneven = (lines: Sized[][]) => Math.max(...lines.map((line) => Math.abs(wide(line) - wide(row) / n)));
    const all = ways.map((way) => ({ lines: way.map(laid), uneven: uneven(way) }));
    type Way = (typeof all)[number];
    const even = least(all, ({ lines, uneven }) => [lines.reduce((sum, line, i) => sum + Math.min(hMax(to), tall(line)) * (i < n - 1 ? 2 : 1), 0), uneven]);
    if (grown(even.lines) === 0) return even.lines;
    const score = ({ lines, uneven }: Way) => [rows(lines), grown(lines), -worded(lines), rows(lines.slice(0, -1)), uneven];
    const best = least(all, score);
    const fills = (way: Way) => way.lines.every((line) => wide(line) === to);
    if (!full || fills(best)) return best.lines;
    const boxes = ({ lines }: Way) =>
      lines.flatMap((line, i) => {
        const h = Math.max(...line.map((s) => Math.max(base.get(s.b)!, keeps(s.b, s.w))));
        return line.filter((s) => need(s.b, s.w) > 0).map((s) => ({ w: s.w, area: s.w * h, last: i === n - 1 }));
      });
    const now = boxes(best);
    const filling = all.filter((way) => fills(way) && rows(way.lines) <= rows(even.lines));
    const same = filling.filter((way) => boxes(way).every((s, i) => s.w >= now[i]!.w && s.area >= now[i]!.area && (now[i]!.last || !s.last)));
    if (same.length > 0) return least(same, score).lines;
    return now.length > 1 && fills(even) ? least(filling, score).lines : best.lines;
  }
  return row.map((s) => laid([s]));
}

function bands(blocks: AboutBlock[]): AboutBlock[][] {
  const list: { end: number; blocks: AboutBlock[] }[] = [];
  for (const b of [...blocks].sort((x, y) => x.row - y.row)) {
    const last = list.at(-1);
    if (last && b.row < last.end) {
      last.blocks.push(b);
      last.end = Math.max(last.end, b.row + b.h);
    } else list.push({ end: b.row + b.h, blocks: [b] });
  }
  return list.map((band) => band.blocks);
}

type Spot = { col: number; row: number; w: number; h: number; reach: number; end: number; line: number; full: boolean; was: number };

type Counted = { next: Map<string, number>; views: Map<string, View[]>; rows: Map<string, number> };
type Straight = { blocks: AboutBlock[]; short: number };

function straight(saved: AboutBlock[], from: number, to: number, rows: Rows, most: number, counted: Counted): Straight | null {
  const k = to / from;
  const cols = across(saved, from, to, NEAREST, rows);
  const spots = new Map<string, Spot>(saved.map((b) => [b.id, { ...b, col: 1, w: 1, ...cols.get(b.id), h: sizeIn(b, from, to).h, reach: 0, end: b.row + b.h, line: 0, full: false, was: b.col }]));
  const spotOf = (b: AboutBlock) => spots.get(b.id)!;
  const crosses = (a: Spot, b: Spot) => a.col < b.col + b.w && b.col < a.col + a.w;
  const moved = new Set<string>();
  const nextRow = (b: AboutBlock, below: (c: AboutBlock) => boolean) => Math.min(Infinity, ...saved.filter((c) => c.row >= b.row + b.h && below(c)).map((c) => c.row));
  const nextWas = (b: AboutBlock) => {
    const next = counted.next.get(b.id) ?? nextRow(b, (c) => c.col < b.col + b.w && b.col < c.col + c.w);
    counted.next.set(b.id, next);
    return next;
  };
  const nextNow = (b: AboutBlock) => nextRow(b, (c) => crosses(spotOf(b), spotOf(c)));
  const held = (b: AboutBlock) => moved.has(b.id) || nextWas(b) < Infinity || nextNow(b) < Infinity;
  const views = (b: AboutBlock, exact: boolean) => {
    if (!exact) return [{ cell: CELL_PX, text: 1, part: 1 }];
    const next = nextWas(b);
    const list = counted.views.get(b.id) ?? TEXT_SIZES.flatMap((text) => (next < Infinity ? shownIn(b, Math.min(hMax(from), next - b.row), from, text) : [{ cell: LEAST_CELL_PX, text, part: 1 }]));
    counted.views.set(b.id, list);
    return list;
  };
  const counts = (b: AboutBlock, w: number, exact = held(b)) => {
    const key = `${b.id} ${w} ${exact}`;
    const rows = counted.rows.get(key) ?? Math.max(...views(b, exact).map((view) => Math.ceil(rowsOfWords(b, w, to, view))));
    counted.rows.set(key, rows);
    return rows;
  };
  const wants = (b: AboutBlock, w: number) => Math.min(Math.ceil(b.h * k) + most, counts(b, w));
  const capped = (b: AboutBlock, w: number) => (nextWas(b) < Infinity ? wants(b, w) : Math.min(wants(b, w), Math.ceil(MOST_GROWTH * b.h * k * Math.max(1, (b.w * k) / w)) + 1));
  for (const band of bands(saved)) {
    if (!band.some((b) => cols.get(b.id)?.apart)) continue;
    for (const b of band) moved.add(b.id);
    if (band.some((b) => b.row !== band[0]!.row)) continue;
    const row = [...band].sort((a, b) => a.col - b.col).map((b) => ({ b, w: spotOf(b).w, h: spotOf(b).h }));
    const full = row.reduce((sum, { b }) => sum + b.w, 0) === from;
    linesOfRow(row, to, full, wants, capped).forEach((list, line) => {
      let col = 1;
      for (const { b, w } of list) {
        Object.assign(spotOf(b), { col, w, line, full: true });
        col += w;
      }
    });
  }
  const closer = gapFor(to) > gapFor(from);
  const startRow = (row: number) => Math.round((row - 1) * k);
  const thin = (b: AboutBlock) => {
    const { w } = spotOf(b);
    if (w < b.w * k) return true;
    const room = startRow(nextNow(b)) - startRow(b.row);
    return room < Infinity && (closer || room < (nextWas(b) - b.row) * k) && wants(b, w) > room;
  };
  const tighter = saved.filter((b) => moved.has(b.id) || thin(b));
  if (tighter.length === 0) return null;
  const pad = inRows(2 * PAD_PX, to, CELL_PX);
  const under = (b: AboutBlock) => saved.filter((c) => c.row >= b.row + b.h && crosses(spotOf(b), spotOf(c)));
  const reach = new Map(
    saved
      .filter((b) => b.kind !== 'image')
      .map((b) => {
        const { w, h } = spotOf(b);
        const free = Math.min(...under(b).map((c) => c.row)) - b.row;
        const thinner = k * Math.max(1, (b.w * k - pad) / Math.max(0.3, w - pad));
        const need = held(b) ? wants(b, w) : capped(b, w);
        const share = free * thinner;
        const rows = need === 0 ? (w < b.w * k ? Math.min(share, b.h * thinner) : h) : thin(b) ? need : Math.min(share, need);
        return [b.id, Math.max(h, Math.min(hMax(to), Math.ceil(rows)))];
      })
  );
  for (const b of saved) spotOf(b).reach = reach.get(b.id) ?? spotOf(b).h;
  for (const b of tighter) {
    const { h, reach: need } = spotOf(b);
    if (need > h && under(b).some((c) => c.row === b.row + b.h))
      for (const c of saved.filter((o) => o.row === b.row && o.h === b.h)) Object.assign(spotOf(c), { h: Math.max(spotOf(c).h, need), reach: Math.max(spotOf(c).reach, need) });
  }
  for (const b of saved.filter((o) => spotOf(o).full)) {
    const line = saved.filter((o) => o.row === b.row && spotOf(o).line === spotOf(b).line);
    if (!saved.some((o) => o.row === b.row && spotOf(o).line > spotOf(b).line)) continue;
    const level = Math.max(...line.filter((o) => o.h >= b.h).map((o) => reach.get(o.id) ?? spotOf(o).h));
    Object.assign(spotOf(b), { h: level, reach: level });
  }
  const placed: Spot[] = [];
  for (const start of [...new Set(saved.map((b) => b.row))].sort((a, b) => a - b)) {
    const now = saved.filter((b) => b.row === start).map(spotOf).sort((a, b) => a.line - b.line || a.col - b.col || a.was - b.was);
    const above = placed.filter((p) => p.end <= start && (p.full || now.some((s) => crosses(s, p))));
    let row = Math.max(startRow(start) + 1, ...above.map((p) => p.row + p.reach));
    for (const s of now) {
      if (s !== now[0] && s.line > now[now.indexOf(s) - 1]!.line) row = Math.max(...now.filter((o) => o.line < s.line).map((o) => o.row + o.reach));
      s.row = row;
      const hit = () => placed.some((p) => crosses(p, s) && s.row < p.row + p.h && p.row < s.row + s.h);
      while (hit()) s.row += 1;
      if (s.row + s.h - 1 > rowsMax(to)) return null;
      placed.push(s);
    }
  }
  const roomFor = (s: Spot) => Math.min(rowsMax(to) + 1, ...placed.filter((p) => p.row >= s.row + s.h && crosses(p, s)).map((p) => p.row)) - s.row;
  const short = saved.reduce((sum, b) => {
    const room = Math.max(spotOf(b).h, roomFor(spotOf(b)));
    if (room >= hMax(to)) return sum;
    const out = Math.min(hMax(to), counts(b, spotOf(b).w, true)) - room;
    return out > 0 ? sum + out + 1 : sum;
  }, 0);
  return { blocks: saved.map((b) => ({ ...b, col: spotOf(b).col, row: spotOf(b).row, w: spotOf(b).w, h: spotOf(b).h })), short };
}

function fitted(saved: AboutBlock[], from: number, to: number, fits: typeof FITS): AboutBlock[] | null {
  for (const fit of fits)
    for (const round of ROUNDS) {
      const blocks = whole(saved, from, to, round, fit);
      if (blocks) return blocks;
    }
  return null;
}

function straightest(saved: AboutBlock[], from: number, to: number, rows: Rows): AboutBlock[] | null {
  const counted: Counted = { next: new Map(), views: new Map(), rows: new Map() };
  let best: Straight | null = null;
  for (const most of MORE_ROWS) {
    const now = straight(saved, from, to, rows, most, counted);
    if (now?.short === 0) return now.blocks;
    if (now && (!best || now.short < best.short)) best = now;
  }
  return best && best.blocks;
}

export function regridded(saved: AboutBlock[], from: number, to: number): AboutBlock[] {
  return (
    straightest(saved, from, to, 'titled') ??
    fitted(saved, from, to, TITLED) ??
    straightest(saved, from, to, 'readable') ??
    fitted(saved, from, to, FITS) ??
    rescaled(saved, from, to, NEAREST, false, 'loose')
  );
}
