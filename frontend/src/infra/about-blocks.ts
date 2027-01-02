import { longestTitleWord } from './about-letters.ts';
import { type Align, type BlockKind, COLOR_KEYS, type ColorKey, type Fill, type Font, GRID_PRESETS, PAD_DEFAULT, padOf, type Phone, type VAlign, valignOf } from './about-shape.ts';
import { brokenName, inLetters } from './coded-name.ts';
import { fitInsert } from './composer-state.ts';
import { beforeClosers, insidePair, isBareSite, started, type Started, startFault, type StartFault } from './link-start.ts';
import { addressFinder, escapeAll, httpUrl, inline, LINK_MAX, LIST_MOST, listStart, markdownToHtml, MD_MAX, textSize, type TextSize, urlFault, type UrlFault } from './markdown.ts';
import type { PictureSizes } from './picture-size.ts';
import { siteFault, type SiteFault } from './site-fault.ts';
import type { Socials } from './socials.ts';
import { fitPoints, noHalves } from './whole-signs.ts';

export {
  type Align,
  ALIGNS,
  BLOCK_KINDS,
  type BlockKind,
  BLOCKS_MAX,
  COLOR_KEYS,
  type ColorKey,
  colsOf,
  type Fill,
  FILLS,
  type Font,
  FONTS,
  GRID_PRESET_NAMES,
  GRID_PRESETS,
  type GridPreset,
  NEW_COLS,
  PAD_DEFAULT,
  PAD_MAX,
  PAD_MIN,
  padOf,
  type Phone,
  PHONES,
  presetOf,
  type VAlign,
  valignOf,
  VALIGNS,
  withBox,
  withCols
} from './about-shape.ts';

export {
  boldHeadsHtml,
  httpUrl,
  inline,
  levelSize,
  LINK_MAX,
  markdownToHtml,
  MD_MAX,
  sameSize,
  SIZE_BASE,
  SIZE_LEVELS,
  SIZE_WORDS,
  sizeLevel,
  SPANS_MAX,
  TEXT_SIZES,
  textSize,
  type TextSize
} from './markdown.ts';

export const ADD_KINDS: readonly BlockKind[] = ['text', 'image', 'socials'];
export const OLD_KINDS: ReadonlySet<BlockKind> = new Set(['panel', 'gallery', 'buttons', 'schedule', 'clip', 'sound', 'stats', 'quote', 'divider']);
export const WEEKDAYS = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'] as const;

export function todayIndex(now: Date = new Date()): number {
  return (now.getDay() + 6) % 7;
}

export function dayShows(b: Pick<AboutBlock, 'days' | 'md'>, day: number): 'day' | 'md' | 'none' {
  const days = b.days ?? [];
  if (days.some((d) => d.trim() !== '')) return days[day]?.trim() ? 'day' : 'none';
  return b.md.trim() ? 'md' : 'none';
}

export function pickCols(n: number): number {
  if (n <= 5) return n;
  return n <= 6 ? 3 : 4;
}

export const PICK_COLS = pickCols(ADD_KINDS.length);
export const PICK_GRID: Record<number, string> = { 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5' };
export const PAD_STEP = 4;
export const ACCENTS = ['', '#5b3ea6', '#1fa58c', '#c4772b', '#c43b5c', '#4f8bff'] as const;
export type FileKind = 'image' | 'video';

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export function cleanHex(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  const hex = t.startsWith('#') ? t : `#${t}`;
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
}

export const SEE_THROUGH = 'transparent';
export const SEE_THROUGH_KEYS: ReadonlySet<ColorKey> = new Set(['edge']);

export interface Rgba {
  hex: string;
  alpha: number;
}

export function splitColor(raw: string): Rgba | null {
  const t = raw.trim().toLowerCase();
  if (t === SEE_THROUGH) return { hex: '', alpha: 0 };
  const hex = t.startsWith('#') ? t : `#${t}`;
  if (/^#[0-9a-f]{6}$/.test(hex)) return { hex, alpha: 100 };
  if (!/^#[0-9a-f]{8}$/.test(hex)) return null;
  const aa = parseInt(hex.slice(7), 16);
  const alpha = aa === 0 ? 0 : aa === 255 ? 100 : Math.min(99, Math.max(1, Math.round((aa / 255) * 100)));
  return { hex: hex.slice(0, 7), alpha };
}

function alphaByte(alpha: number): string {
  return Math.round((Math.min(100, Math.max(0, alpha)) / 100) * 255)
    .toString(16)
    .padStart(2, '0');
}

export function joinColor(hex: string, alpha: number): string {
  const a = Math.round(alpha);
  if (a <= 0) return SEE_THROUGH;
  if (a >= 100) return hex;
  return `${hex}${alphaByte(a)}`;
}

export function colorText(hex: string, alpha: number): string {
  return Math.round(alpha) >= 100 ? hex : `${hex}${alphaByte(alpha)}`;
}

export function cleanColor(raw: string, alpha = false): string | null {
  if (!alpha) return cleanHex(raw);
  const t = raw.trim().toLowerCase();
  if (t === SEE_THROUGH) return SEE_THROUGH;
  const hex = t.startsWith('#') ? t : `#${t}`;
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
  if (!/^#[0-9a-f]{8}$/.test(hex)) return null;
  const aa = hex.slice(7);
  if (aa === 'ff') return hex.slice(0, 7);
  if (aa === '00') return SEE_THROUGH;
  return hex;
}

export const CHECKER = 'repeating-conic-gradient(#c8c8c8 0% 25%, #ffffff 0% 50%) 0 0 / 8px 8px';

export function checkered(color: string): string {
  return `linear-gradient(${color}, ${color}), ${CHECKER}`;
}

export function hexToHsv(hex: string): Hsv {
  const ok = cleanHex(hex) ?? '#000000';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(ok.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: h * 60, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const hue = (((h % 360) + 360) % 360) / 60;
  const sat = Math.min(1, Math.max(0, s));
  const val = Math.min(1, Math.max(0, v));
  const f = (n: number) => {
    const k = (n + hue) % 6;
    return val - val * sat * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${[f(5), f(3), f(1)]
    .map((c) =>
      Math.round(c * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
}

export function inkOn(hex: string): string {
  const ok = cleanHex(hex);
  if (!ok) return '#ffffff';
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(ok.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff';
}

const SCALE_COLS = 10;
export const SPARE_ROWS = 10;
const ROWS_MAX = 100;
const H_MAX = 20;
const UNIT_PX = 66;
const CHARS_PER_CELL = 9;
const GAP = 8;
const TIGHT_GAP = 4;
export const TITLE_MAX = 80;
export const SUB_MAX = 160;

export interface TextFit {
  className: string;
  style: { padding: string; '--side': string; '--fit-y': string; '--fit-min': string };
  inset: string;
  band: string;
}

const GUIDE_GAP = 3;
const FIT_MIN = 4;
export const EDGE_PX = 2;
const LEAST_WORDS_PX = 28;
const KEPT_PX = EDGE_PX + LEAST_WORDS_PX;

export function mostSide(wide: number): number {
  return Math.max(0, (wide - KEPT_PX) / 2);
}

export function sideOf(b: Pick<AboutBlock, 'kind' | 'fill' | 'pad'>, wide: number): number {
  const pad = padOf(b.pad);
  return b.kind === 'text' && b.fill !== 'none' ? Math.min(pad, mostSide(wide)) : pad;
}

export function blockPx(width: number, cols: number, w: number): number {
  return ((width + gapFor(cols)) * w) / cols - gapFor(cols);
}

const SPACE = "before:min-h-[var(--fit-min)] before:flex-[1_1_0px] before:content-[''] after:min-h-[var(--fit-min)] after:flex-[1_1_0px] after:content-['']";
const VALIGN_CLASS: Record<VAlign, string> = { top: 'before:max-h-[var(--fit-y)]', middle: '', bottom: 'after:max-h-[var(--fit-y)]' };

export function textFit(b: Partial<Pick<AboutBlock, 'valign' | 'pad'>>): TextFit {
  const x = padOf(b.pad);
  const y = Math.max(0, x - 4);
  const side = `min(${x}px, var(--most-side, ${x}px))`;
  return {
    className: ['gap-0', SPACE, VALIGN_CLASS[valignOf(b.valign)]].filter(Boolean).join(' '),
    style: { padding: `0px min(${x}px, max(0px, calc((100% - ${KEPT_PX}px) / 2)))`, '--side': side, '--fit-y': `${y}px`, '--fit-min': `${Math.min(y, FIT_MIN)}px` },
    inset: `${Math.max(0, y - GUIDE_GAP)}px max(0px, calc(${side} - ${GUIDE_GAP}px))`,
    band: `${y}px ${side}`
  };
}

function scaled(n: number, cols: number): number {
  return Math.floor((n * cols) / SCALE_COLS);
}

export function rowsMax(cols: number): number {
  return scaled(ROWS_MAX, cols);
}

export function hMax(cols: number): number {
  return scaled(H_MAX, cols);
}

export function gapFor(cols: number): number {
  return cols >= GRID_PRESETS.large ? TIGHT_GAP : GAP;
}

export function unitPx(cols: number): number {
  return (UNIT_PX * SCALE_COLS) / cols;
}

export function spareFade(row: number, base: number, cols: number): number {
  return row <= base ? 1 : Math.max(0.1, 0.5 - ((0.09 * SCALE_COLS) / cols) * (row - base - 1));
}

export interface AboutBlock {
  id: string;
  kind: BlockKind;
  col: number;
  row: number;
  w: number;
  h: number;
  phone: Phone;
  fill: Fill;
  accent: string;
  paint: string;
  ink: string;
  edge: string;
  tint: string;
  from: string;
  to: string;
  font: Font;
  align: Align;
  valign: VAlign;
  pad: number;
  href: string;
  title: string;
  sub: string;
  md: string;
  file: number;
  bg: number;
  held?: string;
  html?: string;
  video?: boolean;
  label?: string;
  link?: string;
  socials?: boolean;
  items?: AboutItem[];
  days?: string[];
}

export interface AboutItem {
  file: number;
  label: string;
  href: string;
}

export interface AboutPage {
  blocks: AboutBlock[];
  cols: number;
  pcols?: number;
  sizes?: PictureSizes;
  avatar: number | null;
  socials: Socials;
  rev?: number;
  followers?: number;
  joined?: string | null;
  changed?: boolean;
  cut?: boolean;
  version?: string | null;
  age?: number | null;
  now?: number | null;
  owner?: string | null;
}

export interface Wants {
  title?: boolean;
  sub?: boolean;
  md?: boolean;
  href?: boolean;
  file?: FileKind;
}

export const WANTS: Record<BlockKind, Wants> = {
  heading: { title: true, sub: true, href: true },
  text: { md: true, href: true },
  image: { href: true, file: 'image' },
  socials: { title: true },
  panel: { title: true },
  gallery: {},
  buttons: {},
  schedule: {},
  clip: { title: true },
  sound: { title: true },
  stats: {},
  quote: {},
  divider: { title: true }
};

export const FONT_WORD: Record<Font, string> = { geist: 'geist', mono: 'geist mono', serif: 'serif', display: 'display' };

export function defaultRows(kind: BlockKind): number {
  if (kind === 'image' || kind === 'panel' || kind === 'gallery' || kind === 'schedule' || kind === 'clip') return 3;
  if (kind === 'socials' || kind === 'sound' || kind === 'stats' || kind === 'divider') return 1;
  return 2;
}

export function startRows(kind: BlockKind, cols: number): number {
  return Math.max(1, Math.round((defaultRows(kind) * cols) / SCALE_COLS));
}

export const GROWS: ReadonlySet<BlockKind> = new Set(['text']);

function textRows(b: Pick<AboutBlock, 'md'>, w: number, cols: number): number {
  const per = Math.max(8, Math.floor((w * CHARS_PER_CELL * SCALE_COLS) / cols));
  let lines = 0;
  for (const l of b.md.split(/\r\n|\r|\n/)) {
    const n = [...l.trim()].length;
    if (n > 0) lines += Math.ceil(n / per);
  }
  const unit = UNIT_PX * SCALE_COLS;
  return Math.floor(((lines * 20 + 28) * cols + unit - 1) / unit);
}

export function rowsFor(b: Pick<AboutBlock, 'kind' | 'md'>, w: number, cols: number): number {
  const d = defaultRows(b.kind);
  return GROWS.has(b.kind) ? Math.min(hMax(cols), Math.max(d, textRows(b, w, cols))) : d;
}

export interface Rect {
  col: number;
  row: number;
  w: number;
  h: number;
}

export function rectOf(b: Rect): Rect {
  return { col: b.col, row: b.row, w: b.w, h: b.h };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;
}

export function onGrid(r: Rect, cols: number): boolean {
  return r.col >= 1 && r.w >= 1 && r.col + r.w - 1 <= cols && r.row >= 1 && r.h >= 1 && r.h <= hMax(cols) && r.row + r.h - 1 <= rowsMax(cols);
}

export function fits(blocks: readonly (Rect & { id: string })[], r: Rect, cols: number, skip?: string): boolean {
  return onGrid(r, cols) && !blocks.some((b) => b.id !== skip && overlaps(b, r));
}

export function usedRows(blocks: readonly Rect[]): number {
  return blocks.reduce((m, b) => Math.max(m, b.row + b.h - 1), 0);
}

export function rowsToFill(room: number, pitch: number, gap: number): number {
  return room > 0 && pitch > 0 ? Math.ceil((room + gap) / pitch) : 0;
}

export function editRows(blocks: readonly Rect[], cols: number, fill = 0): number {
  const used = usedRows(blocks);
  return Math.min(rowsMax(cols), used === 0 && fill > 0 ? fill : Math.max(fill, used + SPARE_ROWS));
}

export function solidRows(blocks: readonly Rect[], fill = 0): number {
  return Math.max(usedRows(blocks), fill) || SPARE_ROWS;
}

export function rowWithin(row: number, h: number, rows: number): number {
  return Math.max(1, Math.min(rows - h + 1, row));
}

export function covering(blocks: readonly (Rect & { id: string })[], col: number, row: number, skip?: string): string | null {
  return blocks.find((b) => b.id !== skip && col >= b.col && col < b.col + b.w && row >= b.row && row < b.row + b.h)?.id ?? null;
}

export interface Occupancy {
  cols: number;
  rows: number;
  at: Int32Array;
  ids: string[];
}

export function occupancy(blocks: readonly (Rect & { id: string })[], cols: number): Occupancy {
  const rows = rowsMax(cols);
  const at = new Int32Array(cols * rows);
  const ids: string[] = [];
  blocks.forEach((b, i) => {
    ids.push(b.id);
    for (let row = Math.max(1, b.row); row < b.row + b.h && row <= rows; row += 1)
      for (let col = Math.max(1, b.col); col < b.col + b.w && col <= cols; col += 1) at[(row - 1) * cols + col - 1] = i + 1;
  });
  return { cols, rows, at, ids };
}

export function occupant(o: Occupancy, col: number, row: number, skip?: string): string | null {
  if (col < 1 || col > o.cols || row < 1 || row > o.rows) return null;
  const n = o.at[(row - 1) * o.cols + col - 1] ?? 0;
  const id = n > 0 ? (o.ids[n - 1] ?? null) : null;
  return id === skip ? null : id;
}

export function fitsIn(o: Occupancy, r: Rect, skip?: string): boolean {
  if (!onGrid(r, o.cols)) return false;
  for (let row = r.row; row < r.row + r.h; row += 1) for (let col = r.col; col < r.col + r.w; col += 1) if (occupant(o, col, row, skip) !== null) return false;
  return true;
}

export function freeAreas(o: Occupancy, rows: number): Rect[] {
  const all: Rect[] = [];
  let above = new Map<string, Rect>();
  for (let row = 1; row <= Math.min(rows, o.rows); row += 1) {
    const here = new Map<string, Rect>();
    for (let col = 1; col <= o.cols; col += 1) {
      if (occupant(o, col, row) !== null) continue;
      const from = col;
      while (col < o.cols && occupant(o, col + 1, row) === null) col += 1;
      const run = `${from}:${col}`;
      const grows = above.get(run);
      const area = grows ?? { col: from, row, w: col - from + 1, h: 0 };
      if (!grows) all.push(area);
      area.h += 1;
      here.set(run, area);
    }
    above = here;
  }
  return all;
}

export function spanned(from: { col: number; row: number }, to: { col: number; row: number }, maxH: number): Rect {
  const end = Math.max(from.row - maxH + 1, Math.min(from.row + maxH - 1, to.row));
  return { col: Math.min(from.col, to.col), row: Math.min(from.row, end), w: Math.abs(to.col - from.col) + 1, h: Math.abs(end - from.row) + 1 };
}

export function firstEmpty(o: Occupancy, rows: number, skip?: string): { col: number; row: number } | null {
  for (let row = 1; row <= Math.min(rows, o.rows); row += 1) for (let col = 1; col <= o.cols; col += 1) if (occupant(o, col, row, skip) === null) return { col, row };
  return null;
}

export function cellAtPoint(x: number, y: number, pitch: number, cols: number, rows: number): { col: number; row: number } {
  const p = Math.max(1, pitch);
  return { col: Math.max(1, Math.min(cols, Math.floor(x / p) + 1)), row: Math.max(1, Math.min(rows, Math.floor(y / p) + 1)) };
}

export function freeRun(blocks: readonly (Rect & { id: string })[], col: number, row: number, cols: number, want = 1): Rect | null {
  const free = (c: number) => c >= 1 && c <= cols && covering(blocks, c, row) === null;
  if (!free(col) || row < 1 || row > rowsMax(cols)) return null;
  let a = col;
  let z = col;
  while (free(a - 1)) a -= 1;
  while (free(z + 1)) z += 1;
  for (let h = Math.min(want, hMax(cols), rowsMax(cols) - row + 1); h > 1; h -= 1) {
    const r = { col: a, row, w: z - a + 1, h };
    if (fits(blocks, r, cols)) return r;
  }
  return { col: a, row, w: z - a + 1, h: 1 };
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export function grown(r: Rect, edge: Edge, dx: number, dy: number, cols: number, maxH: number, rows: number): Rect {
  let { col, row, w, h } = r;
  if (edge.includes('e')) w = Math.max(1, Math.min(cols - col + 1, r.w + dx));
  if (edge.includes('w')) {
    const x = Math.max(1 - r.col, Math.min(r.w - 1, dx));
    col = r.col + x;
    w = r.w - x;
  }
  if (edge.includes('s')) h = Math.max(1, Math.min(maxH, rows - row + 1, r.h + dy));
  if (edge.includes('n')) {
    const y = Math.max(1 - r.row, r.h - maxH, Math.min(r.h - 1, dy));
    row = r.row + y;
    h = r.h - y;
  }
  return { col, row, w, h };
}

export function reach(r: Rect, edge: Edge, dx: number, dy: number, cols: number, maxH: number, rows: number, fits: (r: Rect) => boolean): Rect {
  let x = dx;
  while (x !== 0 && !fits(grown(r, edge, x, 0, cols, maxH, rows))) x -= Math.sign(x);
  let y = dy;
  while (y !== 0 && !fits(grown(r, edge, x, y, cols, maxH, rows))) y -= Math.sign(y);
  return grown(r, edge, x, y, cols, maxH, rows);
}

export function biggest(blocks: readonly (Rect & { id: string })[], b: Rect & { id: string }, cols: number): { w: number; h: number } {
  let w = b.w;
  while (fits(blocks, { ...b, w: w + 1 }, cols, b.id)) w += 1;
  let h = b.h;
  while (fits(blocks, { ...b, h: h + 1 }, cols, b.id)) h += 1;
  return { w, h };
}

export function freeSpot(blocks: readonly (Rect & { id: string })[], w: number, h: number, cols: number, from = 1): Rect {
  for (let row = Math.max(1, from); row + h - 1 <= rowsMax(cols); row += 1) {
    for (let col = 1; col + w - 1 <= cols; col += 1) {
      const r = { col, row, w, h };
      if (fits(blocks, r, cols)) return r;
    }
  }
  return { col: 1, row: usedRows(blocks) + 1, w, h };
}

export function without<T extends { id: string }>(blocks: readonly T[], id: string): T[] {
  return blocks.filter((b) => b.id !== id);
}

export const ACTS_INSET = 12;
export const ACTS_SIDES = ['in', 'above', 'below', 'right', 'left'] as const;
export type ActsSide = (typeof ACTS_SIDES)[number];

export function actsSide(
  blocks: readonly (Rect & { id: string })[],
  b: Rect & { id: string },
  cols: number,
  rows: number,
  cell: number,
  size: { w: number; h: number }
): ActsSide {
  const gap = gapFor(cols);
  const pitch = cell + gap;
  if (b.w * pitch - gap >= size.w + 2 * ACTS_INSET && b.h * pitch - gap >= size.h + 2 * ACTS_INSET) return 'in';
  const wide = Math.ceil(size.w / pitch);
  const tall = Math.ceil(size.h / pitch);
  const down = Math.ceil((size.h + ACTS_INSET) / pitch);
  const across = Math.ceil((size.w + ACTS_INSET) / pitch);
  const end = b.col + b.w - 1;
  const o = occupancy(blocks, cols);
  const free = (r: Rect) => r.row + r.h - 1 <= rows && fitsIn(o, r, b.id);
  const sides: [ActsSide, Rect][] = [
    ['above', { col: end - wide + 1, row: b.row - down, w: wide, h: down }],
    ['below', { col: end - wide + 1, row: b.row + b.h, w: wide, h: down }],
    ['right', { col: end + 1, row: b.row, w: across, h: tall }],
    ['left', { col: b.col - across, row: b.row, w: across, h: tall }]
  ];
  return sides.find(([, r]) => free(r))?.[0] ?? 'in';
}

export function readingOrder<T extends Rect>(blocks: readonly T[]): T[] {
  return [...blocks].sort((a, b) => a.row - b.row || a.col - b.col);
}

export type Round = { w: (n: number) => number; h: (n: number) => number };
export const NEAREST: Round = { w: Math.round, h: Math.round };

export function sizeIn(b: Pick<Rect, 'w' | 'h'>, from: number, to: number, round = NEAREST): Pick<Rect, 'w' | 'h'> {
  const k = to / from;
  return { w: Math.min(to, Math.max(1, round.w(b.w * k))), h: Math.min(hMax(to), Math.max(1, round.h(b.h * k))) };
}

type Across = Map<string, { col: number; w: number; apart?: boolean }>;
const NARROWEST = 0.8;
export type Rows = 'titled' | 'readable' | 'tight' | 'loose';
const NEEDS_WIDTH: ReadonlySet<string | undefined> = new Set<BlockKind>(['heading', 'schedule']);
type Worded = Rect & { id: string } & Partial<Pick<AboutBlock, 'kind' | 'fill' | 'bg' | 'title' | 'file' | 'font'>>;
const TITLE_SIDES_PX = 25;
const SURELY = 0.85;
const TITLE_VIEWS = [
  { em: 18, narrow: 72.4, wide: 135.4 },
  { em: 22.5, narrow: 80.4, wide: 135 }
];
const longest = new WeakMap<Worded, number>();
const titleWide = (b: Worded, cells: number, to: number) => {
  const { kind, fill = 'card', bg = 0, title, file, font = 'geist' } = b;
  if (kind !== 'panel' || !title || !(file || painted({ kind, fill, bg }))) return 0;
  const k = to / GRID_PRESETS.small;
  const word = longest.get(b) ?? longestTitleWord(title, font);
  longest.set(b, word);
  const needs = TITLE_VIEWS.map(({ em, narrow, wide }) => {
    const px = word * em;
    return px * SURELY + TITLE_SIDES_PX > (cells / k) * wide ? 0 : ((px + TITLE_SIDES_PX) / narrow) * k;
  });
  return Math.min(Math.ceil(cells), Math.ceil(Math.max(...needs)));
};
const leastWide = (b: Worded, cells: number, to: number, rows: Rows) => {
  const least = cells < 1.5 ? 1 : Math.max(2, Math.min(Math.floor(cells), Math.ceil(cells * 0.7)));
  return NEEDS_WIDTH.has(b.kind) ? Math.max(least, Math.min(Math.round(cells), to / 2)) : Math.max(least, rows === 'titled' ? titleWide(b, cells, to) : 0);
};

export function across(blocks: readonly Worded[], from: number, to: number, round = NEAREST, rows: Rows = 'readable'): Across {
  const k = to / from;
  const at = (col: number) => Math.round((col - 1) * k);
  if (rows === 'loose')
    return new Map(
      blocks.map((b) => {
        const w = Math.max(b.w * k < 1.5 ? 1 : 2, sizeIn(b, from, to, round).w);
        return [b.id, { col: Math.min(to - w, at(b.col)) + 1, w }];
      })
    );
  const pictures = blocks.filter((b) => b.kind === 'image');
  const all = [...blocks]
    .sort((a, b) => a.col - b.col)
    .map((b) => {
      const least = rows === 'tight' ? 1 : leastWide(b, b.w * k, to, rows);
      const w = Math.max(least, sizeIn(b, from, to, round).w);
      return { id: b.id, row: b.row, end: b.row + b.h, col: b.col, edge: b.col + b.w, w, wide: w, least, picture: pictures.some((p) => p.col === b.col && p.w === b.w), start: 0, left: 0, right: 0 };
    });
  type Box = (typeof all)[number];
  const beside = (a: Box, b: Box) => a.row < b.end && b.row < a.end;
  const room = (list: Box[]) => {
    list.forEach((b, i) => {
      b.left = Math.max(0, ...list.slice(0, i).map((a) => (beside(a, b) && a.edge <= b.col ? a.left + a.w : 0)));
    });
    list.reduceRight<Box[]>((after, b) => {
      b.right = Math.max(0, ...after.map((c) => (beside(b, c) && b.edge <= c.col ? c.right + c.w : 0)));
      return [b, ...after];
    }, []);
    return list.filter((b) => b.left + b.w + b.right > to);
  };
  const lined = new Set<Box>();
  const over = room(all);
  const halfDown = (col: number) => -Math.round((1 - col) * k);
  const thinned = (side: typeof at) => over.filter((b) => b.picture && side(b.edge) - side(b.col) < b.w).length;
  const line = thinned(halfDown) < thinned(at) ? halfDown : at;
  while (over.length > 0) {
    const group = over.splice(0, 1);
    for (const b of group) for (const c of over.filter((o) => beside(o, b))) group.push(...over.splice(over.indexOf(c), 1));
    if (group.every((b) => line(b.edge) - line(b.col) >= Math.max(b.least, NARROWEST * (b.edge - b.col) * k))) group.forEach((b) => lined.add(b));
  }
  for (const b of lined) b.w = Math.max(1, Math.min(b.w, line(b.edge) - line(b.col)));
  const first = new Map(all.map((b) => [b, b.w]));
  let list = all;
  for (let full = room(list); full.length > 0; full = room(list)) {
    const loss = (b: Box) => (b.w - 1) / (b.edge - b.col);
    const spare = full.filter((b) => b.w > b.least);
    if (spare.length > 0) spare.reduce((a, b) => (loss(b) > loss(a) || (loss(b) === loss(a) && a.picture) ? b : a)).w -= 1;
    else {
      full.forEach((b) => {
        b.w = b.wide;
        b.start = Math.min(to - b.w, at(b.col));
      });
      list = list.filter((b) => !full.includes(b));
      for (const b of list) b.w = first.get(b) ?? b.w;
    }
  }
  list.forEach((b, i) => {
    const near = Math.max(b.left, Math.min(to - b.w - b.right, at(b.col)));
    b.start = Math.max(near, ...list.slice(0, i).map((a) => (beside(a, b) && a.edge <= b.col ? a.start + a.w : 0)));
  });
  return new Map(all.map((b) => [b.id, { col: b.start + 1, w: b.w, apart: !list.includes(b) }]));
}

function rowsAdded(blocks: readonly (Rect & { id: string })[], from: number, to: number, round: Round, cols: Across): number[] {
  const k = to / from;
  const at = (row: number) => Math.round((row - 1) * k);
  const starts = blocks.flatMap((b) => {
    const { w, h } = sizeIn(b, from, to, round);
    if ((cols.get(b.id)?.w ?? w) >= w) return [];
    const end = b.row + b.h;
    const next = Math.min(...blocks.filter((c) => c.row >= end && c.col < b.col + b.w && b.col < c.col + c.w).map((c) => c.row));
    return next > end && next < Infinity && at(next) <= at(b.row) + h ? [next] : [];
  });
  return [...new Set(starts)];
}

function freeCell(placed: (Rect & { id: string })[], to: number): Rect {
  for (;;) {
    const cell = freeSpot(placed, 1, 1, to);
    if (fits(placed, cell, to)) return cell;
    const i = placed.reduce((big, b, n) => (b.w * b.h > placed[big]!.w * placed[big]!.h ? n : big), 0);
    const b = placed[i]!;
    placed[i] = b.h > 1 ? { ...b, h: b.h - 1 } : { ...b, w: b.w - 1 };
  }
}

export function rescaled<T extends Rect & { id: string }>(blocks: readonly T[], from: number, to: number, round = NEAREST, roomy = false, rows: Rows = 'readable'): T[] {
  if (from === to) return [...blocks];
  const k = to / from;
  const placed: T[] = [];
  const cols = across(blocks, from, to, round, rows);
  const added = roomy ? rowsAdded(blocks, from, to, round, cols) : [];
  for (const b of readingOrder(blocks)) {
    const { w: wide, h } = sizeIn(b, from, to, round);
    const { col, w } = cols.get(b.id) ?? { col: 1, w: wide };
    const r = { ...b, w, h, col, row: Math.max(1, Math.round((b.row - 1) * k) + 1) + added.filter((row) => row <= b.row).length };
    while (r.row + h - 1 <= rowsMax(to) && placed.some((p) => overlaps(p, r))) r.row += 1;
    if (fits(placed, r, to)) {
      placed.push(r);
      continue;
    }
    const spot = freeSpot(placed, w, h, to);
    placed.push({ ...b, ...(fits(placed, spot, to) ? spot : freeCell(placed, to)) });
  }
  const at = new Map(placed.map((b) => [b.id, b]));
  return blocks.flatMap((b) => at.get(b.id) ?? []);
}

export function gridded(blocks: readonly AboutBlock[], cols: number): AboutBlock[] {
  const out: AboutBlock[] = [];
  let used = 0;
  for (const raw of blocks) {
    const w = raw.w > 0 ? Math.min(cols, raw.w) : cols;
    const b = {
      ...raw,
      w,
      h: raw.h > 0 ? Math.min(hMax(cols), raw.h) : defaultRows(raw.kind),
      col: Math.min(cols - w + 1, Math.max(1, raw.col || 1)),
      row: Math.max(1, raw.row || 1)
    };
    if (!fits(out, b, cols)) {
      b.row = used + 1;
      b.h = Math.min(b.h, rowsMax(cols) - b.row + 1);
      if (b.h < 1) continue;
    }
    out.push(b.col === raw.col && b.row === raw.row && b.w === raw.w && b.h === raw.h ? raw : b);
    used = Math.max(used, b.row + b.h - 1);
  }
  return out;
}

export function cellPx(width: number, cols: number): number {
  return Math.max(1, (width - (cols - 1) * gapFor(cols)) / cols);
}

export function defaultFill(kind: BlockKind): Fill {
  if (kind === 'image') return 'none';
  return 'card';
}

export function fillOf({ kind, fill, bg }: Pick<AboutBlock, 'kind' | 'fill' | 'bg'>): Fill {
  return fill === 'image' && !(bg > 0) ? defaultFill(kind) : fill;
}

export function asFilled(b: AboutBlock): AboutBlock {
  const fill = fillOf(b);
  return fill === b.fill ? b : { ...b, fill };
}

export function painted(b: Pick<AboutBlock, 'kind' | 'fill' | 'bg'>): boolean {
  const fill = fillOf(b);
  return fill === 'accent' || fill === 'image';
}

export function newId(): string {
  let id = 'b';
  while (id.length < 11) id += Math.floor(Math.random() * 36).toString(36);
  return id;
}

export function blankBlock(kind: BlockKind, over: Partial<AboutBlock> = {}): AboutBlock {
  return {
    id: newId(),
    kind,
    col: 1,
    row: 1,
    w: 1,
    h: defaultRows(kind),
    phone: 'full',
    fill: defaultFill(kind),
    accent: '',
    paint: '',
    ink: '',
    edge: '',
    tint: '',
    from: '',
    to: '',
    font: 'geist',
    align: 'left',
    valign: 'middle',
    pad: PAD_DEFAULT,
    href: '',
    title: '',
    sub: '',
    md: '',
    file: 0,
    bg: 0,
    ...over
  };
}

function starterParts(kind: BlockKind): Partial<AboutBlock> {
  switch (kind) {
    case 'heading':
      return { title: 'my page', sub: 'what i do' };
    case 'text':
      return { md: '' };
    default:
      return {};
  }
}

export function starterBlock(kind: BlockKind, cols: number): AboutBlock {
  return blankBlock(kind, { w: cols, ...starterParts(kind) });
}

export type LinkFault = UrlFault | SiteFault | StartFault;

const SITE_NAME = /^(?:[a-z0-9._-]+|\[.+\])$/;

function addressFault(address: string): LinkFault | null {
  const fault = urlFault(address);
  if (fault === 'start') return siteFault(address);
  if (fault) return fault;
  const { hostname } = new URL(address);
  return !SITE_NAME.test(hostname) || brokenName(hostname) ? 'site' : null;
}

const PAIRS_MOST = 3;

function startedFault(link: Started): LinkFault | null {
  const fault = link.address ? addressFault(link.address) : null;
  if (fault === null || fault === 'site') return startFault(link) ?? fault;
  return fault === 'user' && !link.own ? 'start' : fault;
}

function isGood(link: Started): boolean {
  return link.address !== '' && startedFault(link) === null;
}

function withoutClosers(raw: string): Started | null {
  for (const site of beforeClosers(raw)) {
    const link = started(site);
    if (isBareSite(link.address) && isGood(link)) return link;
  }
  return null;
}

function read(raw: string): Started {
  let best: Started | null = null;
  let inner = insidePair(raw);
  for (let pairs = 0; inner !== null && pairs < PAIRS_MOST; pairs += 1) {
    const link = withoutClosers(inner) ?? started(inner);
    if (isGood(link)) best = link;
    inner = insidePair(inner);
  }
  return best ?? withoutClosers(raw) ?? started(raw);
}

export function linkFault(raw: string): LinkFault | null {
  return startedFault(read(raw));
}

export function cleanLink(raw: string): string | null {
  const link = read(raw);
  if (!link.address) return '';
  return startedFault(link) ? null : httpUrl(link.address);
}

export function shownLink(raw: string): string {
  const clean = cleanLink(raw);
  if (!clean) return clean ?? raw;
  const { hostname } = new URL(clean);
  const at = clean.indexOf(hostname);
  const shown = clean.slice(0, at) + inLetters(hostname) + clean.slice(at + hostname.length);
  return cleanLink(shown) === clean ? shown : clean;
}

export function heldLink(next: string, held?: string): string | undefined {
  return linkFault(next) ? (held ?? '') : undefined;
}

function savedBefore(href: string): string {
  const fault = linkFault(href);
  const saved = fault === 'begin' || fault === 'twice' || fault === 'site' ? httpUrl(href) : null;
  return saved && !brokenName(new URL(saved).hostname) ? saved : '';
}

export function ownDrop(link: string, at: number, dropped: string, held?: string): { words: string; href: string; held?: string; faulty: boolean } | null {
  const words = dropped.replace(/\r\n?|\n/g, ' ');
  const put = (text: string) => link.slice(0, at) + text + link.slice(at);
  const href = put(words);
  if (!words) return null;
  if (linkFault(href)) return { words, href, held: cleanLink(link) ?? held ?? savedBefore(link), faulty: true };
  return linkFault(put(` ${words} `)) ? { words, href, held: undefined, faulty: false } : null;
}

function sentLink(b: AboutBlock): string {
  return cleanLink(b.href) ?? b.held ?? savedBefore(b.href);
}

export function withSentLink(b: AboutBlock): AboutBlock {
  const href = sentLink(b);
  return href === b.href ? b : { ...b, href };
}

export function wireBlock(b: AboutBlock): AboutBlock {
  const { html: _html, held: _held, ...rest } = b;
  return {
    ...rest,
    valign: valignOf(b.valign),
    pad: padOf(b.pad),
    ...Object.fromEntries(COLOR_KEYS.map((k) => [k, cleanColor(b[k] ?? '', SEE_THROUGH_KEYS.has(k)) ?? ''])),
    href: sentLink(b),
    title: noHalves(b.title),
    sub: noHalves(b.sub),
    md: noHalves(b.md)
  };
}

export function blockStyle(b: Pick<AboutBlock, 'paint' | 'edge' | 'ink' | 'tint'>, boxed: boolean, paint: boolean): Record<string, string> {
  const style: Record<string, string> = {};
  if (paint && b.paint) style.backgroundColor = b.paint;
  if (boxed && b.edge) style.borderColor = b.edge;
  if (b.ink) style.color = b.ink;
  if (b.tint) style['--ab-tint'] = b.tint;
  return style;
}

export function isVideo(b: Pick<AboutBlock, 'kind' | 'file' | 'video'>): boolean {
  return b.file > 0 && b.kind === 'image' && b.video === true;
}

export function fileSrc(name: string, id: number): string {
  return `/api/users/${encodeURIComponent(name)}/about-file/${id}`;
}

export function filesOf(blocks: readonly AboutBlock[]): number[] {
  return blocks.flatMap((b) => [b.file, b.bg, ...(b.items ?? []).map((i) => i.file)]).filter((id) => id > 0);
}

export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item as T);
  return next;
}

export function withoutSocials<T extends Pick<AboutPage, 'socials'>>(page: T): T {
  return { ...page, socials: { ...page.socials, links: [] } };
}

export function shownBlocks<T extends AboutBlock>(blocks: readonly T[], socials: number): T[] {
  return blocks.filter((b) => !isBlank(b, socials));
}

export function isBlank(b: AboutBlock, socials: number): boolean {
  switch (b.kind) {
    case 'text':
    case 'quote':
      return !b.md.trim();
    case 'image':
    case 'clip':
    case 'sound':
      return b.file === 0;
    case 'gallery':
      return (b.items ?? []).length === 0;
    case 'buttons':
      return !(b.items ?? []).some((i) => i.label.trim() !== '');
    case 'panel':
      return !b.title.trim() && !b.md.trim() && b.file === 0 && !(b.label ?? '').trim();
    case 'socials':
      return socials === 0;
    default:
      return false;
  }
}

const KIND_WORDS: Partial<Record<BlockKind, string>> = { image: 'media' };

export function kindWord(kind: BlockKind): string {
  return KIND_WORDS[kind] ?? kind;
}

export function blockWord(b: AboutBlock): string {
  const first =
    b.md
      .split('\n')
      .find((l) => l.trim())
      ?.replace(/^[#>*\-+\d.)\s]+/, '')
      .replace(/\\([\\*_~[\]{}])|[*_~[\]]/g, '$1') ?? '';
  const word = (WANTS[b.kind].title ? b.title : '') || first;
  return word ? `${kindWord(b.kind)} · ${word.slice(0, 40)}` : kindWord(b.kind);
}

type HNode = string | { tag: string; href: string; size: TextSize | null; head: number; from?: number; kids: HNode[]; worn?: readonly string[]; off?: readonly string[]; bare?: boolean };
type HEl = Exclude<HNode, string>;

const VOID_TAGS = new Set(['br', 'img', 'hr', 'meta', 'link', 'input', 'wbr']);
const SKIP_TAGS = new Set(['script', 'style', 'template', 'head', 'title']);
const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'table',
  'tr',
  'figure'
]);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+[0-9]*);/gi, (all, code: string) => {
    const c = code.toLowerCase();
    if (c.startsWith('#x')) return String.fromCodePoint(Number.parseInt(c.slice(2), 16) || 32);
    if (c.startsWith('#')) return String.fromCodePoint(Number.parseInt(c.slice(1), 10) || 32);
    return ENTITIES[c] ?? all;
  });
}

const STYLED: readonly [string, ReadonlySet<string>, RegExp][] = [
  ['b', new Set(['b', 'strong']), /(?:^|;)\s*font-weight\s*:\s*(?:bold|5(?!00)\d\d|[6-9]\d\d)/i],
  ['i', new Set(['i', 'em']), /(?:^|;)\s*font-style\s*:\s*italic/i],
  ['s', new Set(['s', 'strike', 'del']), /(?:^|;)\s*text-decoration(?:-line)?\s*:[^;]*line-through/i]
];
const UNSTYLED: Record<string, RegExp> = {
  b: /(?:^|;)\s*font-weight\s*:\s*(?:normal|lighter|(?:500|[1-4]?\d?\d)(?![\d.]))/i,
  i: /(?:^|;)\s*font-style\s*:\s*normal/i,
  s: /(?:^|;)\s*text-decoration(?:-line)?\s*:(?![^;]*line-through)/i
};
const STYLED_TAGS = new Set(['p', 'a', 'u', 'span', ...STYLED.flatMap(([, tags]) => [...tags])]);
export const STYLE_SIZES: Record<string, TextSize> = { '0.75em': 'xs', '0.875em': 'sm', 'min(1.25em, 8rem)': 'lg', 'min(1.5em, 8rem)': 'xl', 'min(2em, 8rem)': '2xl' };
const STYLE_SIZE = /(?:^|;)\s*font-size\s*:\s*([^;]*[^;\s])/i;

function inStyle(el: HEl, attrs: string, open: readonly HEl[]): HEl {
  const written = /(?:^|\s)style="([^"]*)"/i.exec(attrs)?.[1] ?? '';
  const style = STYLED_TAGS.has(el.tag) ? written : '';
  const none = STYLED.filter(([tag]) => UNSTYLED[tag]?.test(style));
  el.off = none.map(([tag]) => tag).filter((tag) => tag !== 's');
  el.bare = none.some(([, tags]) => tags.has(el.tag));
  const above = (open[open.length - 1]?.worn ?? []).filter((tag) => !el.off?.includes(tag));
  const own = STYLED.filter(([, , on]) => on.test(style));
  el.worn = [...above, ...own.map(([tag]) => tag)];
  const marks = ([tag, tags]: (typeof STYLED)[number]) => (el.off?.includes(tag) ? [] : open.slice(open.findLastIndex((n) => n.off?.includes(tag)) + 1).filter((n) => tags.has(n.tag) && !n.bare));
  const lit = (look: (typeof STYLED)[number]) => above.includes(look[0]) || marks(look).length > 0;
  const inside = (look: (typeof STYLED)[number]) => marks(look).some((n) => n.head < 0);
  const again = el.bare || STYLED.some((look) => look[1].has(el.tag) && (above.includes(look[0]) || inside(look) || (own.includes(look) && lit(look))));
  const size = el.size ? undefined : STYLE_SIZES[STYLE_SIZE.exec(style)?.[1] ?? ''];
  const line = el.tag === 'p';
  const kid = again || line ? { ...el, tag: 'span' } : el;
  const drawn = own.reduce<HEl>(
    (inner, look) => (lit(look) || look[1].has(el.tag) ? inner : { tag: look[0], href: '', size: null, head: -1, kids: [inner] }),
    size ? { tag: 'span', href: '', size, head: -1, kids: [kid] } : kid
  );
  return line ? { ...el, kids: drawn === kid ? el.kids : [drawn] } : drawn;
}

function addWorn(kids: HNode[], n: HNode) {
  const last = kids.at(-1);
  const look = typeof n === 'string' || n.worn ? undefined : STYLED.find(([tag]) => tag === n.tag);
  if (!look || typeof n === 'string' || typeof last !== 'object' || last.head >= 0 || last.off?.length || !look[1].has(last.tag)) kids.push(n);
  else for (const kid of n.kids) addWorn(last.kids, kid);
}

const takesOff = (n: HNode, tag: string): boolean => typeof n !== 'string' && (n.off?.includes(tag) || n.kids.some((k) => takesOff(k, tag)));

function aroundPlain(nodes: HNode[], mark: HEl, tag: string): HNode[] {
  const out: HNode[] = [];
  let run: HEl | null = null;
  for (const n of nodes) {
    if (typeof n === 'string' || !takesOff(n, tag)) {
      if (!run) out.push((run = { ...mark, kids: [] }));
      run.kids.push(n);
      continue;
    }
    run = null;
    const off = [...(n.off ?? []), ...(mark.off ?? [])];
    out.push({ ...n, off, kids: n.off?.includes(tag) ? n.kids : aroundPlain(n.kids, mark, tag) });
  }
  return out;
}

function liftPlain(nodes: HNode[]): HNode[] {
  return nodes.flatMap((n) => {
    if (typeof n === 'string') return [n];
    const kids = liftPlain(n.kids);
    const look = STYLED.find(([, tags]) => tags.has(n.tag));
    return look && kids.some((k) => takesOff(k, look[0])) ? aroundPlain(kids, n, look[0]) : [{ ...n, kids }];
  });
}

function parseHtml(html: string): HNode[] {
  const root: HEl = { tag: '#root', href: '', size: null, head: -1, kids: [] };
  const stack: HEl[] = [root];
  let skip = 0;
  let plain = false;
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+|<)/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const top = stack[stack.length - 1] ?? root;
    if (m[4] !== undefined) {
      if (!skip) top.kids.push(decodeEntities(m[4]));
      continue;
    }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (SKIP_TAGS.has(tag)) {
      skip = Math.max(0, skip + (m[1] ? -1 : 1));
      continue;
    }
    if (skip) continue;
    if (m[1]) {
      const at = stack.map((n) => n.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3] ?? '');
    const size = tag === 'span' ? /(?:^|\s)data-size\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+))/i.exec(m[3] ?? '') : null;
    const head = tag === 'strong' || tag === 'span' ? /(?:^|\s)data-head="([0-6])"/.exec(m[3] ?? '') : null;
    const el: HEl = {
      tag,
      href: decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? ''),
      size: textSize(size?.[1] ?? size?.[2] ?? size?.[3]),
      head: Number(head?.[1] ?? -1),
      from: tag === 'ol' ? listStart(/(?:^|\s)start="([^"]*)"/i.exec(m[3] ?? '')?.[1]) : undefined,
      kids: []
    };
    addWorn(top.kids, inStyle(el, m[3] ?? '', stack));
    if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(m[3] ?? '')) stack.push(el);
    plain ||= el.off !== undefined && el.off.length > 0;
  }
  return plain ? liftPlain(root.kids) : root.kids;
}

const LEAN_ON = '\ufdd0';
const LEAN_OFF = '\ufdd1';
const BOLD_ON = '\ufdd2';
const BOLD_OFF = '\ufdd3';
const TYPED_STAR = '\ufdd4';
const TYPED_SLASH = '\ufdd5';
const TYPED_BAR = '\ufdd6';
const TYPED_WAVE = '\ufdd7';
const TYPED_OPEN = '\ufdd8';
const TYPED_CLOSE = '\ufdd9';
const TYPED_CURL = '\ufdda';
const ADDRESS_STAR = '\ufddb';
const ADDRESS_WAVE = '\ufddc';
const ADDRESS_BAR = '\ufddd';
const LINK_EDGE = '\ufdde';
const WORDS_COLON = '\ufddf';
const ADDRESS_AS: Record<string, string> = { '*': ADDRESS_STAR, '~': ADDRESS_WAVE, _: ADDRESS_BAR };
const ADDRESS_OF: Record<string, [string, string]> = { [ADDRESS_STAR]: ['*', '%2A'], [ADDRESS_WAVE]: ['~', '%7E'], [ADDRESS_BAR]: ['_', '%5F'] };
const TYPED_AS: Record<string, string> = { '*': TYPED_STAR, '\\': TYPED_SLASH, _: TYPED_BAR, '~': TYPED_WAVE, '[': TYPED_OPEN, ']': TYPED_CLOSE, '{': TYPED_CURL };
const SIGN_OF: Record<string, string> = Object.fromEntries(Object.entries(TYPED_AS).map(([sign, typed]) => [typed, sign]));
const OWN_SIGNS = /[\ufdd0-\ufddf]/g;
const STAR_SIGNS = /[\ufdd0-\ufdd3]/g;
const TYPED_SIGNS = /[\ufdd4-\ufdda]/g;
const ADDRESS_SIGNS = /[\ufddb-\ufddd]/g;
const ADDRESS_MARKS = /\*|~~+|__+/g;
const TYPED_LINES = /[\ufdd6-\ufdda]/g;
const SIGNS_IN_TEXT = /\\(?=[\\`*_{}[\]()#+\-.!~>|<&"']|\s*$)|(?<=\\)[[\]{]|\*|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|(?<=[~\s]|^)~|~(?=[~\s]|$)/gu;
const ADDRESS_OR_SIGN = /\]\((?:[^()\s\ufdd4-\ufdda]|\([^()\s\ufdd4-\ufdda]*\))+\)|(?<!(?![\u{10000}-\u{10ffff}])[\p{L}\p{N}])https?:\/\/(?:(?!\]\()[^\s<>"])+|[\ufdd4-\ufdda]/gu;
const LEANS_MEET = /(?<![\ufdd1\ufdd3])\ufdd1\ufdd0(?![\ufdd0\ufdd2])/g;
const LEANS_MEET_ALONE = /(?<![*\ufdd1\ufdd3\ufdd4])\ufdd1\ufdd0(?![\ufdd0\ufdd2\ufdd4])/g;
const LEANING = /\ufdd0[^\ufdd0\ufdd1]*\ufdd1/g;
const BOLDS_MEET = /\ufdd3\ufdd2/g;
const BOLDS_MEET_ALONE = /(?<![*\ufdd4])\ufdd3\ufdd2(?!\ufdd4)/g;
const LEAN_TAGS = new Set(['i', 'em']);
const MD_MARKS: Record<string, string> = { u: '__', s: '~~', strike: '~~', del: '~~' };

export function wrapMark(mark: string, inner: string, end = mark): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  if (!m || !m[2]) return inner;
  return `${m[1]}${mark}${m[2]}${end}${m[3]}`;
}

type Bold = 'line' | 'mark' | 'done';

const isBold = (n: HEl) => n.tag === 'b' || n.tag === 'strong';

function headLevel(nodes: HNode[]): number {
  let level = -1;
  const allBold = (list: HNode[], bold: boolean, head: number): boolean =>
    list.every((n) => {
      if (typeof n !== 'string') return allBold(n.kids, bold || isBold(n), Math.max(head, n.head));
      if (!n.replace(/\u200b/g, '').trim()) return true;
      if (level < 0) level = head;
      return bold;
    });
  return allBold(nodes, false, 0) ? Math.max(0, level) : 0;
}

function boldMd(n: HEl, sized: boolean, bold: Bold): string {
  if (bold === 'line') return markedMd(n.kids, sized, 'mark');
  if (bold === 'done') return markedMd(n.kids, sized, 'done');
  return wrapMark(BOLD_ON, markedMd(n.kids, sized, n.head < 0 ? 'mark' : 'done'), BOLD_OFF);
}

const holdsBlock = (n: HEl): boolean => n.kids.some((k) => typeof k !== 'string' && (BLOCK_TAGS.has(k.tag) || holdsBlock(k)));

function loneSigns(s: string, open: string, close: string): Set<number> {
  const opens: number[] = [];
  const lone = new Set<number>();
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === open) opens.push(i);
    else if (s[i] === close && opens.pop() === undefined) lone.add(i);
  }
  for (const at of opens) lone.add(at);
  return lone;
}

function pairedAddress(href: string, sized = false): string {
  const lone = new Set([...loneSigns(href, '(', ')'), ...(sized ? loneSigns(href.replace(/\\./g, 'xx'), '{', '}') : [])]);
  const out = href.replace(/[(){}]/g, (c, at: number) => (lone.has(at) ? `%${c.charCodeAt(0).toString(16).toUpperCase()}` : c));
  return out.length <= LINK_MAX ? out : href;
}

const addressSigns = (address: string) => address.replace(ADDRESS_MARKS, (marks) => (ADDRESS_AS[marks[0] ?? ''] ?? '').repeat(marks.length));

const wordSigns = (words: string) => words.replace(/(?<=https?):(?=\/\/)/g, WORDS_COLON);

const isLink = (n: HEl) => n.tag === 'a' && httpUrl(n.href) !== null;

function besideLinks(nodes: HNode[], outer: HEl): HNode[] {
  let kids: HNode[] = [];
  const parts: HNode[] = [{ ...outer, kids }];
  const next = (link?: HNode) => {
    kids = [];
    if (link) parts.push(link);
    parts.push({ ...outer, kids });
  };
  for (const n of nodes) {
    if (typeof n === 'string') kids.push(n);
    else if (isLink(n)) next(n);
    else
      besideLinks(n.kids, n).forEach((part, i, all) => {
        if (i % 2) next({ ...n, kids: [part] });
        else if (typeof part !== 'string' && (part.kids.length || all.length === 1)) kids.push(part);
      });
  }
  return parts;
}

function sizedBraces(text: string): string {
  const paired = new Set<number>();
  const addresses = /https?:\/\/[^\s\\/?#]+[/?#](?:(?!https?:\/\/)[^\s\\])*/g;
  for (let hit = text.includes(TYPED_SLASH) || !text.includes('{') ? null : addresses.exec(text); hit; hit = addresses.exec(text)) {
    const { 0: address, index } = hit;
    addresses.lastIndex = index + 1;
    if (!httpUrl(address)) continue;
    const lone = loneSigns(address, '{', '}');
    for (const { index: at } of address.matchAll(/[{}]/g)) if (!lone.has(at)) paired.add(index + at);
  }
  return text.replace(/(?<!\\)\{|\}/g, (c, at: number) => (paired.has(at) ? c : `\\${c}`));
}

function markedMd(nodes: HNode[], sized: boolean, bold: Bold): string {
  let out = '';
  for (const n of nodes) {
    if (typeof n === 'string') {
      const text = n
        .replace(/\u200b/g, '')
        .replace(OWN_SIGNS, '')
        .replace(/\u00a0/g, ' ')
        .replace(/[\t\n\r]+/g, ' ')
        .replace(SIGNS_IN_TEXT, (sign) => TYPED_AS[sign] ?? sign)
        .replace(/\{(?=(?:xs|sm|lg|xl|2xl)\|)/g, '\\{');
      out += sized ? sizedBraces(text) : text;
      continue;
    }
    if (n.tag === 'br') {
      out += '\n';
      continue;
    }
    if (isBold(n)) {
      out += boldMd(n, sized, bold);
      continue;
    }
    const beside = isLink(n) ? besideLinks(n.kids, n) : [n];
    if (beside.length > 1) {
      out += markedMd(beside, sized, bold);
      continue;
    }
    const inner = markedMd(n.kids, sized || (n.tag === 'span' && n.size !== null), bold);
    const mark = MD_MARKS[n.tag];
    if (mark) out += wrapMark(mark, inner);
    else if (LEAN_TAGS.has(n.tag)) out += wrapMark(LEAN_ON, inner, LEAN_OFF);
    else if (n.tag === 'span' && n.size) out += wrapMark(`{${n.size}|`, inner, '}');
    else if (n.tag === 'a') {
      const href = httpUrl(n.href);
      const words = inner.trim();
      out += href && words ? wrapMark(`${LINK_EDGE}[`, holdsBlock(n) ? words : inner, `${LINK_EDGE}](${addressSigns(pairedAddress(href, sized))})${LINK_EDGE}`) : inner;
    } else if (BLOCK_TAGS.has(n.tag)) out += ` ${inner} `;
    else out += inner;
  }
  return out;
}

function starred(line: string, leans: RegExp, bolds: RegExp): string {
  return line
    .replace(leans, '')
    .replace(LEANING, (words) => words.replace(bolds, ''))
    .replace(STAR_SIGNS, (sign) => (sign < BOLD_ON ? '*' : '**'));
}

const asTyped = (s: string) => s.replace(TYPED_SIGNS, (sign) => SIGN_OF[sign] ?? sign).replaceAll(WORDS_COLON, ':');

function eachSign(line: string, put: (found: string) => string): string {
  const { addressStop } = addressFinder(asTyped(line));
  const signs = new RegExp(ADDRESS_OR_SIGN);
  let out = '';
  let from = 0;
  for (let hit = signs.exec(line); hit; hit = signs.exec(line)) {
    const end = hit[0].startsWith('http') ? Math.min(addressStop(hit.index), signs.lastIndex) : signs.lastIndex;
    out += line.slice(from, hit.index) + put(line.slice(hit.index, end));
    from = end;
    signs.lastIndex = end;
  }
  return out + line.slice(from);
}

const readBack = (line: string) => inline(line).replace(/<\/?a\b[^>]*>|<\/em><em>|<\/strong><strong>/g, '');

const signsIn = (html: string) => html.match(TYPED_SIGNS)?.length ?? 0;

function slashed(line: string): string | null {
  const alone = starred(line, LEANS_MEET_ALONE, BOLDS_MEET_ALONE);
  const typed = asTyped(alone);
  if (typed === alone || typed.search(/[*\\_~]/) === typed.length - 1) return typed;
  const whole = starred(line, LEANS_MEET, BOLDS_MEET);
  const shown = readBack(whole);
  const want = asTyped(shown);
  if (readBack(typed) === want) return typed;
  const kept = Array.from({ length: signsIn(whole) }, () => false);
  let last = -1;
  for (let step = 2; ; step *= 2) {
    let sign = 0;
    const now = eachSign(whole, (found) => {
      const slash = found.length === 1 && kept[sign] ? '\\' : '';
      sign += signsIn(found);
      return slash + asTyped(found);
    }).replaceAll(WORDS_COLON, ':');
    const read = readBack(now);
    if (read === want) return now;
    const left = [...kept.keys()].filter((i) => !kept[i]);
    if (!left.length) return null;
    let at = 0;
    while (read[at] === want[at]) at += 1;
    const beside = at <= last || /[\ufdd4-\ufdda](?:<[^>]*>)*$/.test(shown.slice(0, at));
    const from = signsIn(shown.slice(0, at)) - (beside ? 1 : 0);
    const next = left.findIndex((i) => i >= from);
    const start = next < 0 || (step > 2 && next > left.length - step) ? Math.max(0, left.length - step) : next;
    for (const i of left.slice(start, start + step)) kept[i] = true;
    last = at;
  }
}

function plainSigns(signed: string): string {
  const line = eachSign(signed, (found) => (found.length > 1 ? found.replace(TYPED_LINES, asTyped) : found));
  const starsOnly = line.replace(TYPED_LINES, asTyped);
  const stars = slashed(starsOnly) ?? asTyped(starred(starsOnly, LEANS_MEET_ALONE, BOLDS_MEET_ALONE));
  if (starsOnly === line || readBack(stars) === asTyped(readBack(starred(line, LEANS_MEET, BOLDS_MEET)))) return stars;
  return slashed(line) ?? stars;
}

const TYPED_BRACKETS = /[\ufdd8\ufdd9]/g;
const SLASHED_BRACKET = /\ufdd5(?=[\ufdd8\ufdd9\]])/g;
const SLASHES_END = /\ufdd5+$/;
const spelled = (line: string) => asTyped(line.replace(SLASHED_BRACKET, 'x')).replace(STAR_SIGNS, '*').replace(ADDRESS_SIGNS, 'x');

type Guard = 'none' | 'words' | 'brackets';

function typedBrackets(line: string, guard: Guard = 'none'): string {
  const words = (part: string) => (guard === 'none' ? String : wordSigns)(part.replaceAll(']', '\\]'));
  const parts = line.split(LINK_EDGE).map((part, n) => (n % 3 === 1 ? words(part) : part));
  const whole = parts.join('');
  if (!parts.some((part, n) => n % 3 === 0 && /[[\ufdd8]/.test(part))) return whole;
  const shown = spelled(whole);
  const { bracket, bareEnd, pairedClose } = addressFinder(shown);
  let slashed = false;
  let out = '';
  let from = 0;
  let at = 0;
  let past = 0;
  parts.forEach((part, n) => {
    if (n % 3 === 0)
      for (const { 0: sign, index } of part.matchAll(/[[\ufdd8]|https?:\/\//g)) {
        const i = at + index;
        if (i < past) continue;
        if (sign.length > 1) {
          past = bareEnd(i);
          continue;
        }
        const found = bracket(i);
        const next = shown.indexOf('[', i + 1);
        const close = pairedClose(i);
        const held = !found && close >= 0 && (sign === TYPED_OPEN || whole[close] === TYPED_CLOSE);
        if (guard !== 'brackets' && found?.href && (next < 0 || next > found.close)) {
          past = found.end;
        } else if (guard === 'brackets' || found || held) {
          slashed ||= guard === 'brackets' || held;
          out += `${whole.slice(from, i).replace(SLASHES_END, (slashes) => '\\\\'.repeat(slashes.length))}\\[`;
          from = i + 1;
        }
      }
    at += part.length;
  });
  const kept = out + whole.slice(from);
  const read = (md: string) => inline(starred(md, LEANS_MEET, BOLDS_MEET).replace(TYPED_BRACKETS, asTyped).replaceAll(WORDS_COLON, ':')).replaceAll(TYPED_SLASH, '\\');
  return !out || (!slashed && read(kept) === read(whole)) ? whole : kept;
}

const linksIn = (line: string) => inline(line).split('<a ').length;

const ownLink = (words: string, href: string) => `${LINK_EDGE}[${words}${LINK_EDGE}](${addressSigns(pairedAddress(href))})${LINK_EDGE}`;

const LOOK_MARKS = /[\ufdd0-\ufdd3]|~~|__/;
const EVERY_LOOK_MARK = new RegExp(LOOK_MARKS, 'g');

const styledEnd = (line: string, i: number, end: number) => i + (line.slice(i, end).split(LOOK_MARKS, 1)[0] ?? '').length;

function linkedAddresses(line: string): string {
  const { bareEnd } = addressFinder(spelled(line));
  const { bareEnd: endAtLook, bareEndIn: endAtLookIn } = addressFinder(spelled(line.replace(EVERY_LOOK_MARK, (mark) => ' '.repeat(mark.length))));
  let out = '';
  let from = 0;
  line.split(LINK_EDGE).reduce((at, part, n) => {
    if (n % 3 === 0)
      for (const { index } of part.matchAll(/https?:\/\//g)) {
        const i = at + index;
        if (i < from) continue;
        const plainEnd = bareEnd(i);
        const beforeLink = line.slice(i, plainEnd).split(LINK_EDGE, 1)[0] ?? '';
        const stop = i + beforeLink.length;
        const touchesLink = stop < plainEnd;
        const lookEnd = touchesLink ? endAtLookIn(i, stop) : endAtLook(i);
        const end = lookEnd > i ? lookEnd : styledEnd(line, i, stop);
        const words = line.slice(i, end);
        if (!words || (!touchesLink && asTyped(line.slice(i, plainEnd + 2)).search(/[*\ufdd0-\ufdd3]|~~|__/) < 0)) continue;
        out += line.slice(from, i).replace(/\\$/, TYPED_SLASH) + ownLink(end < plainEnd ? words.replace(/\\$/, TYPED_SLASH) : words, asTyped(words));
        from = end;
      }
    return at + part.length + 1;
  }, 0);
  return out + line.slice(from);
}

const evenSigns = (signs: string) => signs.split(LEAN_ON).length === signs.split(LEAN_OFF).length && signs.split(BOLD_ON).length === signs.split(BOLD_OFF).length && signs.split('~~').length % 2 === 1 && signs.split('__').length % 2 === 1;

function typedLinks(line: string, slashedToo: boolean): string {
  if (!/[\]\ufdd9]\(\s*https?:/i.test(line)) return line;
  const { bareEnd, behind } = addressFinder(spelled(line));
  let opens: number[] = [];
  let group = -1;
  let out = '';
  let from = 0;
  let past = 0;
  line.split(LINK_EDGE).reduce((at, part, n) => {
    if (n % 3) {
      opens = [];
      group = -1;
      return at + part.length + 1;
    }
    for (const { 0: sign, index } of part.matchAll(/[[\]\ufdd8\ufdd9]|https?:\/\//g)) {
      const i = at + index;
      if (i < past) continue;
      if (sign.length > 1) past = styledEnd(line, i, bareEnd(i));
      else if (sign === '[' || sign === TYPED_OPEN) opens.push(i);
      else {
        group = opens.pop() ?? group;
        const found = group < 0 ? null : behind(i);
        if (!found?.href) continue;
        past = found.end + 1;
        const words = line.slice(group + 1, i);
        if (evenSigns(words) && !(/[[\]\ufdd8\ufdd9]/.test(words) ? /[\s\ufdd0-\ufdd3\ufdde]/ : /[\ufdd0-\ufdd3\ufdde]/).test(line.slice(i, past)) && (slashedToo || line[group - 1] !== TYPED_SLASH)) {
          out += line.slice(from, group) + ownLink(words, found.href);
          from = past;
        }
        opens = [];
        group = -1;
      }
    }
    return at + part.length + 1;
  }, 0);
  return out + line.slice(from);
}

function meantBy(line: string): string {
  const parts = linkedAddresses(line)
    .split(LINK_EDGE)
    .map((part, n) => (n % 3 === 2 ? '' : (n % 3 ? wordSigns(part.slice(1)) : part).replaceAll('[', TYPED_OPEN)));
  return asTyped(readBack(starred(parts.join(LINK_EDGE), LEANS_MEET, BOLDS_MEET))).replaceAll(LINK_EDGE, '');
}

const OWN_ADDRESS = /\[(?=https?:\/\/)/g;
const SLASHED_SIGN = /\\([\\`*_{}[\]()#+\-.!~>|<&"'])/g;
const DRAWS_MAX = 24;

type OwnLink = { from: number; to: number; words: string };

function ownAddresses(line: string): OwnLink[] {
  const { bracket } = addressFinder(line);
  const links: OwnLink[] = [];
  let past = 0;
  for (const { index } of line.matchAll(OWN_ADDRESS)) {
    const found = index < past ? null : bracket(index);
    if (!found?.href) continue;
    const words = line.slice(index + 1, found.close).replace(SLASHED_SIGN, '$1');
    if (words !== found.href && httpUrl(words) !== found.href) continue;
    past = found.end + 1;
    links.push({ from: index, to: past, words });
  }
  return links;
}

function withBare(line: string, links: readonly OwnLink[]): string {
  let out = '';
  let from = 0;
  for (const link of links) {
    out += line.slice(from, link.from) + link.words;
    from = link.to;
  }
  return out + line.slice(from);
}

function endingAlone(line: string, links: readonly OwnLink[]): OwnLink[] {
  const bare = withBare(line, links);
  const { bareEnd } = addressFinder(bare);
  let shorter = 0;
  return links.filter(({ from, to, words }) => {
    const start = from - shorter;
    const end = start + words.length;
    shorter += to - from - words.length;
    return bareEnd(start) === end || /[}*~_]/.test(bare[end] ?? '');
  });
}

function openBrackets(line: string, drawn: string): string {
  let close = line.lastIndexOf(']');
  while (close > 0 && line[close + 1] === '(') close = line.lastIndexOf(']', close - 1);
  const open = line.replace(SLASHED_SIGN, (slashed, sign, at: number) => (sign === '[' && at < close ? sign : slashed));
  return open !== line && inline(open) === drawn ? open : line;
}

function bareAddresses(line: string): string {
  if (line.search(OWN_ADDRESS) < 0) return line;
  const links = ownAddresses(line);
  if (!links.length) return line;
  const drawn = inline(line);
  const all = withBare(line, links);
  if (inline(all) === drawn) return openBrackets(all, drawn);
  let out = line;
  let bare: OwnLink[] = [];
  let draws = 0;
  const shorten = (some: OwnLink[]) => {
    if (!some.length || draws >= DRAWS_MAX) return;
    draws += 1;
    const next = withBare(line, [...bare, ...some]);
    if (inline(next) === drawn) {
      bare = [...bare, ...some];
      out = next;
    } else if (some.length > 1) {
      shorten(some.slice(0, some.length / 2));
      shorten(some.slice(some.length / 2));
    }
  };
  shorten(endingAlone(line, links));
  return bare.length ? openBrackets(out, drawn) : out;
}

let lastLines = new Map<string, string>();
let theseLines = new Map<string, string>();

export function dropLines(): void {
  lastLines.clear();
  theseLines.clear();
}

function writtenLine(signed: string): string {
  const line = theseLines.get(signed) ?? lastLines.get(signed) ?? bareAddresses(linkedLine(signed));
  theseLines.set(signed, line);
  return line;
}

function linkedLine(signed: string): string {
  const now = writtenSigns(signed);
  if (!/https?:/.test(signed) || asTyped(signed).search(/[*\]\ufdd0-\ufdd3]|~~|__/) < 0) return now;
  const shown = readBack(now);
  const linked = typedLinks(signed, true);
  const want = meantBy(linked);
  if (shown === want || shown === meantBy(typedLinks(signed, false))) return now;
  for (const guard of ['words', 'brackets'] as const) {
    const other = writtenSigns(linkedAddresses(linked), guard);
    if (readBack(other) === want) return other;
  }
  return now;
}

function writtenSigns(signed: string, guard: Guard = 'none'): string {
  const line = typedBrackets(signed, guard);
  const withHex = (signs: string) => plainSigns(line.replace(ADDRESS_SIGNS, (sign) => ADDRESS_OF[sign]?.[signs.includes(sign) ? 1 : 0] ?? sign));
  const now = withHex('');
  if (line.search(ADDRESS_SIGNS) < 0) return now;
  const meant = starred(line.replace(ADDRESS_SIGNS, 'x'), LEANS_MEET, BOLDS_MEET);
  const want = asTyped(readBack(meant));
  if (readBack(now) === want) return now;
  const links = linksIn(meant);
  for (const signs of [ADDRESS_STAR, ADDRESS_WAVE, ADDRESS_BAR, ADDRESS_STAR + ADDRESS_WAVE + ADDRESS_BAR]) {
    if (signs.length === 1 && !line.includes(signs)) continue;
    const kept = withHex(signs);
    if (readBack(kept) === want && linksIn(kept) === links) return kept;
  }
  return now;
}

const OWN_WORDS = ' ';
const HELD_WORDS = '  ';
const GROUP = '#group';
const HTTP = /https?:\/\//gi;
const HTTP_OR_SPACE = /https?:\/\/|\s/gi;
const LETTER = /[\p{L}\p{N}]/u;
const LINK_TAG = /<a href="([^"]*)">([\s\S]*?)<\/a>/g;

const lead = (n: HEl) => (n.tag === 'a' ? /^ {0,2}/.exec(n.href)![0] : '');

const plainCodes = (address: string) => address.replace(/%(?:2[89A]|5F|7[BDE])/g, decodeURIComponent);

const saysAddress = (words: string, href: string) => plainCodes(httpUrl(words) ?? words) === plainCodes(href.trim());

type Leaf = { kids: HNode[]; i: number; link: HEl | null; look: string };
type AddressLink = { el: HEl; from: number; to: number; last: number };

const leafText = ({ kids, i }: Leaf) => kids[i] as string;

function leafLines(nodes: HNode[], lines: Leaf[][] = [[]], link: HEl | null = null, look: readonly string[] = []): Leaf[][] {
  nodes.forEach((n, i) => {
    if (typeof n === 'string') {
      nodes[i] = n.replace(/\u200b/g, '');
      if (nodes[i]) lines.at(-1)!.push({ kids: nodes, i, link, look: look.join() });
      return;
    }
    const block = n.tag === 'br' || BLOCK_TAGS.has(n.tag);
    if (block) lines.push([]);
    if (lead(n) && holdsBlock(n)) n.href = n.href.trim();
    const rows = lead(n) ? splitAtBreaks(n.kids) : [];
    if (rows.length > 1)
      Object.assign(n, {
        tag: GROUP,
        kids: rows
          .flatMap((kids) => [
            { ...n, tag: 'br', kids: [] },
            { ...n, kids }
          ])
          .slice(1)
      });
    const worn = isBold(n) ? 'b' : LEAN_TAGS.has(n.tag) ? 'i' : (MD_MARKS[n.tag] ?? (n.tag === 'span' ? n.size : null));
    leafLines(n.kids, lines, n.tag === 'a' ? n : link, worn && !look.includes(worn) ? [...look, worn].sort() : look);
    if (block) lines.push([]);
  });
  return lines;
}

function cutKids(kids: HNode[], at: number): [HNode[], HNode[]] {
  const before: HNode[] = [];
  const behind: HNode[] = [];
  let left = at;
  const lengthOf = (n: HNode): number => (typeof n === 'string' ? n.length : n.kids.reduce((sum, k) => sum + lengthOf(k), 0));
  for (const n of kids) {
    const size = lengthOf(n);
    if (left >= size) before.push(n);
    else if (left <= 0) behind.push(n);
    else if (typeof n === 'string') {
      before.push(n.slice(0, left));
      behind.push(n.slice(left));
    } else {
      const [first, second] = cutKids(n.kids, left);
      before.push({ ...n, kids: first });
      behind.push({ ...n, kids: second });
    }
    left -= size;
  }
  return [before, behind];
}

function addressLine(leaves: Leaf[]): { text: string; links: AddressLink[]; endOf: (from: number) => number } {
  const links: AddressLink[] = [];
  const gaps = new Set<number>();
  let text = '';
  let behind: string | null = null;
  leaves.forEach((leaf, last) => {
    const { link, look } = leaf;
    const own = link !== null && lead(link) !== '';
    const from = text.length;
    const known = links.at(-1);
    const inside = own && known?.el === link;
    if (behind !== null && !inside && (behind !== look || (link && !own))) {
      gaps.add(from);
      behind = null;
    }
    text += leafText(leaf);
    if (inside) Object.assign(known, { to: text.length, last });
    else if (own) links.push({ el: link, from, to: text.length, last });
    if (own) behind = look;
    else if (/\s/.test(leafText(leaf))) behind = null;
  });
  let next = 0;
  let space = -1;
  for (const { 0: sign, index } of text.matchAll(HTTP_OR_SPACE)) {
    if (sign.length === 1) {
      space = index;
      continue;
    }
    while (next < links.length && links[next]!.to <= index) next += 1;
    const link = links[next];
    if (link && link.from < index) continue;
    if ((links[next - 1]?.to ?? -1) > space + 1 || (link?.from === index && LETTER.test(text[index - 1] ?? ''))) gaps.add(index);
  }
  const at = [...gaps].sort((a, b) => a - b);
  const spaced = [0, ...at].map((from, i) => text.slice(from, at[i] ?? text.length)).join(' ');
  const { bareEnd } = addressFinder(spaced.replace(HTTP, (sign) => sign.toLowerCase()));
  let passed = 0;
  return {
    text,
    links,
    endOf: (from) => {
      while (passed < at.length && at[passed]! <= from) passed += 1;
      return bareEnd(from + passed) - passed;
    }
  };
}

function settleLine(leaves: Leaf[]): boolean[] {
  if (!leaves.some(({ link }) => link && lead(link))) return [];
  const { text, links, endOf } = addressLine(leaves);
  let taken = 0;
  return links.map(({ el, from: start, to, last }) => {
    const from = Math.max(start, taken);
    const same = from === start && saysAddress(text.slice(from, to), el.href);
    if (same && lead(el) === HELD_WORDS) return false;
    const end = from < to ? endOf(from) : from;
    if (same && end === to) return false;
    taken = end;
    if (end === from) {
      el.tag = GROUP;
      return true;
    }
    el.href = httpUrl(text.slice(from, end)) ?? '';
    if (end < to) {
      const [inside, outside] = cutKids(el.kids, end - from);
      Object.assign(el, { tag: GROUP, kids: [{ ...el, kids: inside }, ...outside] });
    }
    const home = leaves[last]!;
    for (let i = last + 1, left = end - to; left > 0; i += 1) {
      const leaf = leaves[i]!;
      const words = leafText(leaf);
      home.kids[home.i] = leafText(home) + words.slice(0, left);
      leaf.kids[leaf.i] = words.slice(left);
      left -= words.length;
    }
    return true;
  });
}

function ungrouped(nodes: HNode[], out: HNode[] = []): HNode[] {
  for (const n of nodes) {
    if (typeof n !== 'string') {
      if (n.tag === GROUP) ungrouped(n.kids, out);
      else out.push({ ...n, kids: ungrouped(n.kids) });
    } else if (typeof out.at(-1) === 'string') out.push(`${out.pop()}${n}`);
    else out.push(n);
  }
  return out;
}

const settle = (nodes: HNode[]) => leafLines(nodes).flatMap(settleLine);

const wordsIn = (n: HNode): string => (typeof n === 'string' ? n : n.kids.map(wordsIn).join(''));

const endsAddress = (n: HNode): boolean => typeof n !== 'string' && (n.tag === 'a' || n.tag === 'u' || n.tag === 'br' || BLOCK_TAGS.has(n.tag) || n.kids.some(endsAddress));

const JOINS_BEHIND = /[/=][\p{L}\p{N}]/u;
const JOINS_NEXT = /[/.?=&#-]/;

function wholeAddress(run: HNode[], made: HEl[]): HNode[] {
  const pieces = run.map(wordsIn);
  const text = pieces.join('');
  if (run.length < 2 || !text.includes('://')) return run;
  let length = 0;
  const starts = pieces.map((piece) => (length += piece.length) - piece.length);
  const { bareEnd, bareEndIn } = addressFinder(text);
  const links: [number, number][] = [];
  for (const { index: from } of text.matchAll(/https?:\/\/\S*/g)) {
    const first = starts.findLastIndex((start) => start <= from);
    const plain = starts[first + 1] ?? length;
    if (typeof run[first] !== 'string' || !httpUrl(text.slice(from, plain))) continue;
    const whole = bareEnd(from);
    const stop = starts.find((start, i) => {
      if (i <= first || start >= whole || typeof run[i] === 'string' || JOINS_BEHIND.test(text.slice(start - 1, start + 1))) return false;
      const next = starts[i + 1] ?? length;
      return next + 1 >= whole || typeof run[i + 1] !== 'string' || !JOINS_NEXT.test(text[next] ?? '');
    });
    const end = stop === undefined ? whole : bareEndIn(from, stop);
    if (end > plain) links.push([from, end]);
  }
  return links.reduceRight<HNode[]>((rest, [from, end]) => {
    const [until, behind] = cutKids(rest, end);
    const [before, kids] = cutKids(until, from);
    const link: HEl = { tag: 'a', href: text.slice(from, end), size: null, head: -1, kids };
    made.push(link);
    return [...before, link, ...behind];
  }, run);
}

function wholeAddresses(nodes: HNode[], made: HEl[]): HNode[] {
  const out: HNode[] = [];
  let run: HNode[] = [];
  const flush = () => {
    out.push(...wholeAddress(run, made));
    run = [];
  };
  for (const n of nodes) {
    if (typeof n === 'string') run.push(n.replace(/\u200b/g, ''));
    else {
      const ends = endsAddress(n);
      if (ends) flush();
      (ends ? out : run).push(n.tag === 'a' || n.tag === 'u' ? n : { ...n, kids: wholeAddresses(n.kids, made) });
    }
  }
  flush();
  return out;
}

function settledNodes(html: string): HNode[] {
  const nodes = parseHtml(html);
  if (!html.includes(`href="${OWN_WORDS}`)) return nodes;
  settle(nodes);
  return ungrouped(nodes);
}

export function openedHtml(html: string): string {
  const marked = html.replace(LINK_TAG, (link, href: string, words: string) =>
    saysAddress(decodeEntities(words.replace(/<[^>]*>/g, '')), decodeEntities(href)) ? link.replace('"', `"${OWN_WORDS}`) : link
  );
  if (marked === html) return html;
  const moved = settle(parseHtml(marked));
  let next = 0;
  return marked.replaceAll(`<a href="${OWN_WORDS}`, (tag) => (moved[next++] ? `<a href="${HELD_WORDS}` : tag));
}

type MdBlock = { kind: 'p' | 'h2' | 'h3' | 'ul' | 'ol' | 'quote'; lines: string[]; from?: number };

function linesOf(s: string): string[] {
  return s
    .split('\n')
    .map((l) => l.replace(/ {2,}/g, ' ').trim())
    .filter(Boolean);
}

function splitAtBreaks(nodes: HNode[]): HNode[][] {
  let line: HNode[] = [];
  const lines = [line];
  for (const n of nodes) {
    if (typeof n === 'string') {
      line.push(n);
      continue;
    }
    const parts = n.tag === 'br' ? [null, null] : splitAtBreaks(n.kids).map((kids) => ({ ...n, kids }));
    parts.forEach((part, i) => {
      if (i) lines.push((line = []));
      if (part) line.push(part);
    });
  }
  return lines;
}

const signedLines = (nodes: HNode[], bold: Bold = 'mark') => splitAtBreaks(nodes).flatMap((line) => linesOf(markedMd(line, false, bold)));

const textLines = (nodes: HNode[]) => signedLines(nodes).map(writtenLine);

function mdBlocks(nodes: HNode[], out: MdBlock[]): MdBlock[] {
  let run: HNode[] = [];
  const flush = () => {
    const lines = textLines(run);
    if (lines.length) out.push({ kind: 'p', lines });
    run = [];
  };
  for (const n of nodes) {
    if (typeof n === 'string' || !BLOCK_TAGS.has(n.tag)) {
      run.push(n);
      continue;
    }
    flush();
    if (n.tag === 'ul' || n.tag === 'ol') {
      const lines = n.kids.flatMap((k) => (typeof k !== 'string' && k.tag === 'li' ? [writtenLine(linesOf(markedMd(k.kids, false, 'mark')).join(' '))] : linesOf(markedMd([k], false, 'mark')).map(writtenLine)));
      const items = lines.filter(Boolean);
      if (items.length) out.push({ kind: n.tag, lines: items, from: n.from });
    } else if (/^h[1-6]$/.test(n.tag)) {
      const text = writtenLine(linesOf(markedMd(n.kids, false, 'mark')).join(' '));
      if (text) out.push({ kind: Number(n.tag[1]) <= 2 ? 'h2' : 'h3', lines: [text] });
    } else if (n.tag === 'blockquote') {
      const lines = textLines(n.kids);
      if (lines.length) out.push({ kind: 'quote', lines });
    } else if (n.kids.some((k) => typeof k !== 'string' && BLOCK_TAGS.has(k.tag))) mdBlocks(n.kids, out);
    else {
      const level = headLevel(n.kids);
      const lines = signedLines(n.kids, level ? 'line' : 'mark');
      if (lines.length) out.push({ kind: 'p', lines: lines.map((l, i) => (!level ? writtenLine(l) : i && !inline(starred(typedBrackets(l), LEANS_MEET_ALONE, BOLDS_MEET_ALONE)).includes('<') ? writtenLine(`**${l}**`) : `${'#'.repeat(level)} ${writtenLine(l)}`)) });
    }
  }
  flush();
  return out;
}

const blocksMd = (nodes: HNode[]) =>
  mdBlocks(nodes, [])
    .map((b) => {
      if (b.kind === 'h2') return `## ${b.lines[0]}`;
      if (b.kind === 'h3') return `### ${b.lines[0]}`;
      if (b.kind === 'ul') return b.lines.map((l) => `- ${l}`).join('\n');
      if (b.kind === 'ol') return b.lines.map((l, i) => `${Math.min(LIST_MOST, (b.from ?? 1) + i)}. ${l}`).join('\n');
      if (b.kind === 'quote') return b.lines.map((l) => `> ${l}`).join('\n');
      return b.lines.join('\n');
    })
    .join('\n\n');

const lettersOf = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, '');

export function htmlToMarkdown(html: string): string {
  lastLines = theseLines;
  theseLines = new Map();
  const nodes = settledNodes(html);
  const made: HEl[] = [];
  const whole = html.includes('://') ? wholeAddresses(nodes, made) : nodes;
  if (made.length) {
    const md = blocksMd(whole);
    const old = blocksMd(nodes);
    const letters = lettersOf(markdownToHtml(md));
    return letters === nodes.map(wordsIn).join('').replace(/[\s\u200b]+/g, '') || letters === lettersOf(markdownToHtml(old)) ? md : old;
  }
  return blocksMd(nodes);
}

export function capLines(s: string, max: number): string {
  return fitPoints(s.replace(/\r\n?/g, '\n').replace(/\t/g, ' '), max);
}

export function capText(s: string, max: number): string {
  return fitPoints(s.replace(/[\r\n]+/g, ' '), max);
}

export interface Gap {
  before: string;
  line: string;
  after: string;
  rows?: { first: string; line: string; last: string; words: boolean; sized: number };
}

const HEAD = / data-head="[1-9]"/;
const LAST_HEAD = / data-head="[1-9]"(?![^]* data-head=)/;
const NO_HEAD = ' data-head="0"';
const SIZES = / data-size="[^"]*"/g;

export function fitGap(text: string, gap: Gap, max = MD_MAX): string {
  const { before, after } = gap;
  const { first, line, last, words, sized } = gap.rows ?? { first: gap.line, line: gap.line, last: after, words: true, sized: Infinity };
  const bare = line.replace(SIZES, '');
  const saved = (cut: string) => {
    const [top = '', ...rows] = escapeAll(cut).split('\n');
    const md = (start: string, joins: string[]) => htmlToMarkdown(start + top + rows.map((row, i) => joins[i] + row).join('') + (rows.length ? last : after));
    const joins = rows.map((_, i) => (i === 0 ? first : i < sized ? line : bare));
    const whole = md(before, joins);
    if (!gap.rows || !rows.length || !HEAD.test(first)) return whole;
    const plain = md(words && HEAD.test(gap.line) ? before.replace(LAST_HEAD, NO_HEAD) : before, joins.map((join, i) => (words && i === rows.length - 1 ? join : join.replace(HEAD, NO_HEAD))));
    return plain.length < whole.length ? plain : whole;
  };
  const roomForBlanks = (cut: string, md: string) => {
    const letters = cut.trimEnd();
    const room = Math.max(0, max - md.length);
    return cut.length - letters.length <= room || saved(letters) !== md ? cut : cut.slice(0, letters.length + room);
  };
  const whole = fitInsert('', 0, 0, text, MD_MAX);
  if (!whole) return whole;
  const md = saved(whole);
  if (md.length <= max) return roomForBlanks(whole, md);
  let low = 0;
  let high = whole.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (saved(whole.slice(0, mid)).length <= max) low = mid;
    else high = mid - 1;
  }
  const cut = fitInsert('', 0, 0, whole, low);
  return roomForBlanks(cut, saved(cut));
}
