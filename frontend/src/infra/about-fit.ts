import { type AboutBlock, across, biggest, hMax, NEAREST, rescaled, type Round, type Rows, rowsMax, sizeIn } from './about-blocks.ts';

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

const CELL_PX = 72;
const GAP_PX = 8;
const PAD_PX = 12;
const TIGHT_PAD_PX = 7;
const SMALL = 8;
const FACE_PX = 72;
const PLAIN = { letter: 7, line: 22.75 };
const TITLES = { heading: { letter: 13, line: 30 }, panel: { letter: 14, line: 23 } };
const QUOTED = { letter: 8.6, line: 24 };
const MONO = 1.15;
const BUTTON_PX = 36;
const HEADING_LINES = 2;
const MOST_LINES = 60;
const MOST_GROWTH = 2;

function linesOf(text: string, letters: number): number {
  let lines = 0;
  let read = 0;
  const all = () => (lines * text.length) / Math.max(1, Math.min(read, text.length));
  for (const line of text.slice(0, MOST_LINES * (letters + 2)).split(/\r\n|\r|\n/)) {
    if (lines >= MOST_LINES) return all();
    let used = 0;
    lines += 1;
    for (const word of line.trim().split(/\s+/)) {
      const long = [...word].length;
      read += word.length + 1;
      if (used > 0 && used + 1 + long > letters) {
        lines += 1;
        used = 0;
      }
      used += long + (used > 0 ? 1 : 0);
      if (lines >= MOST_LINES) return all();
      while (used > letters) {
        lines += 1;
        used -= letters;
      }
    }
  }
  return lines;
}

function rowsOfWords(b: AboutBlock, w: number, cols: number): number | null {
  const pad = 2 * (b.pad || PAD_PX);
  const wide = (w * CELL_PX * SMALL) / cols - GAP_PX - pad - (b.kind === 'heading' ? FACE_PX : 0);
  const tall = (text: string | undefined, { letter, line }: typeof PLAIN) => (text ? linesOf(text, Math.max(3, Math.floor(wide / (letter * (b.font === 'mono' ? MONO : 1))))) * line : 0);
  const title = tall(b.title, b.kind === 'heading' || b.kind === 'panel' ? TITLES[b.kind] : PLAIN);
  const sub = tall(b.sub, PLAIN);
  const px = (inside: number) => Math.ceil(((inside + 2 * (b.pad || TIGHT_PAD_PX) + GAP_PX) * cols) / (CELL_PX * SMALL));
  if (b.kind === 'heading') return px(Math.max(FACE_PX, Math.min(title, HEADING_LINES * TITLES.heading.line) + sub) + (b.fill === 'accent' || b.fill === 'image' ? pad : 0));
  if (b.kind === 'text') return px(tall(b.md, PLAIN));
  if (b.kind === 'quote') return px(tall(b.md, QUOTED) + sub);
  if (b.kind === 'schedule') return px(2 * PLAIN.line + Math.max(0, ...(b.days ?? []).map((day) => tall(day, PLAIN))));
  if (b.kind === 'panel' && b.file === 0) return px(title + tall(b.md, PLAIN) + (b.label ? BUTTON_PX : 0));
  return null;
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

function straight(saved: AboutBlock[], from: number, to: number, rows: Rows): AboutBlock[] | null {
  const k = to / from;
  const cols = across(saved, from, to, NEAREST, rows);
  const spots = new Map<string, Spot>(saved.map((b) => [b.id, { ...b, col: 1, w: 1, ...cols.get(b.id), h: sizeIn(b, from, to).h, reach: 0, end: b.row + b.h, line: 0, full: false, was: b.col }]));
  const spotOf = (b: AboutBlock) => spots.get(b.id)!;
  const crosses = (a: Spot, b: Spot) => a.col < b.col + b.w && b.col < a.col + a.w;
  const moved = new Set<string>();
  const seen = new Map<string, number>();
  const wants = (b: AboutBlock, w: number) => {
    const key = `${b.id} ${w}`;
    const rows = seen.get(key) ?? rowsOfWords(b, w, to) ?? 0;
    seen.set(key, rows);
    return rows;
  };
  const needs = (b: AboutBlock, w: number) => Math.min(wants(b, w), Math.ceil(MOST_GROWTH * b.h * k * Math.max(1, (b.w * k) / w)) + 1);
  for (const band of bands(saved)) {
    if (!band.some((b) => cols.get(b.id)?.apart)) continue;
    for (const b of band) moved.add(b.id);
    if (band.some((b) => b.row !== band[0]!.row)) continue;
    const row = [...band].sort((a, b) => a.col - b.col).map((b) => ({ b, w: spotOf(b).w, h: spotOf(b).h }));
    const full = row.reduce((sum, { b }) => sum + b.w, 0) === from;
    linesOfRow(row, to, full, wants, needs).forEach((list, line) => {
      let col = 1;
      for (const { b, w } of list) {
        Object.assign(spotOf(b), { col, w, line, full: true });
        col += w;
      }
    });
  }
  const tighter = saved.filter((b) => moved.has(b.id) || spotOf(b).w < b.w * k);
  if (tighter.length === 0) return null;
  const pad = ((GAP_PX + 2 * PAD_PX) * to) / (CELL_PX * SMALL);
  const under = (b: AboutBlock) => saved.filter((c) => c.row >= b.row + b.h && crosses(spotOf(b), spotOf(c)));
  const reach = new Map(
    saved
      .filter((b) => b.kind !== 'image')
      .map((b) => {
        const { w, h } = spotOf(b);
        const free = Math.min(...under(b).map((c) => c.row)) - b.row;
        const thinner = k * Math.max(1, (b.w * k - pad) / Math.max(0.3, w - pad));
        const need = needs(b, w) || (w < b.w * k ? b.h * thinner : h);
        return [b.id, Math.max(h, Math.min(hMax(to), Math.ceil(Math.min(free * thinner, need))))];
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
    let row = Math.max(Math.round((start - 1) * k) + 1, ...above.map((p) => p.row + p.reach));
    for (const s of now) {
      if (s !== now[0] && s.line > now[now.indexOf(s) - 1]!.line) row = Math.max(...now.filter((o) => o.line < s.line).map((o) => o.row + o.reach));
      s.row = row;
      const hit = () => placed.some((p) => crosses(p, s) && s.row < p.row + p.h && p.row < s.row + s.h);
      while (hit()) s.row += 1;
      if (s.row + s.h - 1 > rowsMax(to)) return null;
      placed.push(s);
    }
  }
  return saved.map((b) => ({ ...b, col: spotOf(b).col, row: spotOf(b).row, w: spotOf(b).w, h: spotOf(b).h }));
}

function fitted(saved: AboutBlock[], from: number, to: number, fits: typeof FITS): AboutBlock[] | null {
  for (const fit of fits)
    for (const round of ROUNDS) {
      const blocks = whole(saved, from, to, round, fit);
      if (blocks) return blocks;
    }
  return null;
}

export function regridded(saved: AboutBlock[], from: number, to: number): AboutBlock[] {
  return (
    straight(saved, from, to, 'titled') ??
    fitted(saved, from, to, TITLED) ??
    straight(saved, from, to, 'readable') ??
    fitted(saved, from, to, FITS) ??
    rescaled(saved, from, to, NEAREST, false, 'loose')
  );
}
