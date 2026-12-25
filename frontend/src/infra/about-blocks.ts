import { longestTitleWord } from './about-letters.ts';
import { fitInsert } from './composer-text.ts';
import type { Socials } from './socials.ts';

export const BLOCK_KINDS = ['heading', 'text', 'panel', 'image', 'gallery', 'buttons', 'socials', 'schedule', 'clip', 'sound', 'stats', 'quote', 'divider'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];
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
export const PHONES = ['full', 'half', 'hide'] as const;
export type Phone = (typeof PHONES)[number];
export const FILLS = ['none', 'card', 'accent', 'image'] as const;
export type Fill = (typeof FILLS)[number];
export const FONTS = ['geist', 'mono', 'serif', 'display'] as const;
export type Font = (typeof FONTS)[number];
export const ALIGNS = ['left', 'center', 'right'] as const;
export type Align = (typeof ALIGNS)[number];
export const VALIGNS = ['top', 'middle', 'bottom'] as const;
export type VAlign = (typeof VALIGNS)[number];
export const PAD_MIN = 0;
export const PAD_MAX = 48;
export const PAD_STEP = 4;
export const PAD_DEFAULT = 12;
export const ACCENTS = ['', '#5b3ea6', '#1fa58c', '#c4772b', '#c43b5c', '#4f8bff'] as const;
export type FileKind = 'image' | 'video';
export const COLOR_KEYS = ['accent', 'paint', 'ink', 'edge', 'tint', 'from', 'to'] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];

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

export const GRID_PRESETS = { small: 8, normal: 16, large: 32 } as const;
export type GridPreset = keyof typeof GRID_PRESETS;
const SCALE_COLS = 10;
export const NEW_COLS = GRID_PRESETS.normal;
export const SPARE_ROWS = 10;
const ROWS_MAX = 100;
const H_MAX = 20;
const UNIT_PX = 66;
const CHARS_PER_CELL = 9;
const GAP = 8;
const TIGHT_GAP = 4;
export const BLOCKS_MAX = 60;
export const TITLE_MAX = 80;
export const SUB_MAX = 160;
export const MD_MAX = 10_000;
export const LINK_MAX = 500;

export const GRID_PRESET_NAMES = Object.keys(GRID_PRESETS) as GridPreset[];

export function presetOf(cols: number): GridPreset | null {
  return GRID_PRESET_NAMES.find((p) => GRID_PRESETS[p] === cols) ?? null;
}

export function colsOf(raw: unknown): number {
  return typeof raw === 'number' && presetOf(raw) !== null ? raw : NEW_COLS;
}

export function valignOf(raw: unknown): VAlign {
  return VALIGNS.find((v) => v === raw) ?? 'middle';
}

export function padOf(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(PAD_MAX, Math.max(PAD_MIN, Math.round(raw))) : PAD_DEFAULT;
}

export function withBox<T extends Partial<Pick<AboutBlock, 'valign' | 'pad'>>>(b: T): T & Pick<AboutBlock, 'valign' | 'pad'> {
  return { ...b, valign: valignOf(b.valign), pad: padOf(b.pad) };
}

export function withCols(page: AboutPage): AboutPage {
  return { ...page, cols: colsOf(page.cols), ...(page.blocks && { blocks: page.blocks.map(withBox) }) };
}

export interface TextFit {
  className: string;
  style: { padding: string; '--fit-y': string; '--fit-min': string };
  inset: string;
  band: string;
}

const GUIDE_GAP = 3;
const FIT_MIN = 4;

const SPACE = "before:min-h-[var(--fit-min)] before:flex-[1_1_0px] before:content-[''] after:min-h-[var(--fit-min)] after:flex-[1_1_0px] after:content-['']";
const VALIGN_CLASS: Record<VAlign, string> = { top: 'before:max-h-[var(--fit-y)]', middle: '', bottom: 'after:max-h-[var(--fit-y)]' };

export function textFit(b: Partial<Pick<AboutBlock, 'valign' | 'pad'>>): TextFit {
  const x = padOf(b.pad);
  const y = Math.max(0, x - 4);
  const box = `${y}px ${x}px`;
  const inset = `${Math.max(0, y - GUIDE_GAP)}px ${Math.max(0, x - GUIDE_GAP)}px`;
  return {
    className: ['gap-0', SPACE, VALIGN_CLASS[valignOf(b.valign)]].filter(Boolean).join(' '),
    style: { padding: `0px ${x}px`, '--fit-y': `${y}px`, '--fit-min': `${Math.min(y, FIT_MIN)}px` },
    inset,
    band: box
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
  avatar: number | null;
  socials: Socials;
  followers?: number;
  joined?: string | null;
  changed?: boolean;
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

export function editRows(blocks: readonly Rect[], cols: number): number {
  return Math.min(rowsMax(cols), usedRows(blocks) + SPARE_ROWS);
}

export function solidRows(blocks: readonly Rect[]): number {
  return usedRows(blocks) || SPARE_ROWS;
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

export function addSpot(blocks: readonly (Rect & { id: string })[], h: number, cols: number): Rect {
  const under = freeSpot(blocks, cols, h, cols, usedRows(blocks) + 1);
  if (fits(blocks, under, cols)) return under;
  for (let tall = h; tall > 0; tall -= 1)
    for (let wide = cols; wide > 0; wide -= 1) {
      const spot = freeSpot(blocks, wide, tall, cols);
      if (fits(blocks, spot, cols)) return spot;
    }
  return under;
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
type Worded = Rect & { id: string } & Partial<Pick<AboutBlock, 'kind' | 'fill' | 'title' | 'file' | 'font'>>;
const TITLE_SIDES_PX = 25;
const SURELY = 0.85;
const TITLE_VIEWS = [
  { em: 18, narrow: 72.4, wide: 135.4 },
  { em: 22.5, narrow: 80.4, wide: 135 }
];
const longest = new WeakMap<Worded, number>();
const titleWide = (b: Worded, cells: number, to: number) => {
  const { kind, fill, title, file, font = 'geist' } = b;
  if (kind !== 'panel' || !title || !(file || fill === 'accent' || fill === 'image')) return 0;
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

export function httpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > LINK_MAX) return null;
  try {
    const url = new URL(trimmed);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password) return null;
    return url.href.length <= LINK_MAX ? url.href : null;
  } catch {
    return null;
  }
}

export function cleanLink(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return httpUrl(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`);
}

export function wireBlock(b: AboutBlock): AboutBlock {
  const { html: _html, ...rest } = b;
  return {
    ...rest,
    valign: valignOf(b.valign),
    pad: padOf(b.pad),
    ...Object.fromEntries(COLOR_KEYS.map((k) => [k, cleanColor(b[k] ?? '', SEE_THROUGH_KEYS.has(k)) ?? ''])),
    href: cleanLink(b.href) ?? ''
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

function escapeText(c: string): string {
  if (c === '&') return '&amp;';
  if (c === '<') return '&lt;';
  if (c === '>') return '&gt;';
  if (c === '"') return '&quot;';
  return c;
}

function escapeAll(s: string): string {
  let out = '';
  for (const c of s) out += escapeText(c);
  return out;
}

const PUNCT = '\\`*_{}[]()#+-.!~>|<&"\'';

const DEPTH_MAX = 32;
const STAR = 42;
const SLASH = 92;
const OPEN = 123;
const CLOSE = 125;

type Spots = Int32Array;

function spots(s: string, step: (i: number, next: Spots) => number): Spots {
  const out = new Int32Array(s.length + 2).fill(-1);
  for (let i = s.length - 1; i >= 0; i -= 1) out[i] = step(i, out);
  return out;
}

function markSpots(s: string, mark: string): Spots {
  const first = mark.charCodeAt(0);
  const single = mark.length === 1;
  return spots(s, (i, next) => {
    const c = s.charCodeAt(i);
    if (c === SLASH) return next[i + 2]!;
    if (c !== first) return next[i + 1]!;
    const twice = s.charCodeAt(i + 1) === first;
    if (single) return twice ? next[i + 2]! : i;
    return twice ? i : next[i + 1]!;
  });
}

function braceSpots(s: string): Spots {
  return spots(s, (i, next) => {
    const c = s.charCodeAt(i);
    if (c === SLASH) return next[i + 2]!;
    if (c === CLOSE) return i;
    if (c !== OPEN) return next[i + 1]!;
    const inner = next[i + 1]!;
    return inner < 0 ? -1 : next[inner + 1]!;
  });
}

function starSpots(s: string, strong: boolean): Spots {
  const want = strong ? 2 : 1;
  return spots(s, (i, next) => {
    const c = s.charCodeAt(i);
    if (c === SLASH) return next[i + 2]!;
    if (c !== STAR) return next[i + 1]!;
    const n = starRun(s, i);
    if (n === 3) return (i << 2) | 2;
    if (n === want) return i << 2;
    const after = next[i + n]!;
    return after < 0 ? -1 : after ^ 1;
  });
}

interface Scan {
  s: string;
  links: boolean;
  depth: number;
  spots: Map<string, Spots>;
  word: [number, number];
}

function spotAt(scan: Scan, i: number, key: string, make: (s: string) => Spots): number {
  let found = scan.spots.get(key);
  if (!found) scan.spots.set(key, (found = make(scan.s)));
  return found[i]!;
}

function findClose(scan: Scan, from: number, mark: string): number {
  return spotAt(scan, from, mark, (s) => markSpots(s, mark));
}

function innerHtml(scan: Scan, from: number, to: number, links = scan.links): string {
  return inline(scan.s.slice(from, to), links, scan.depth + 1);
}

const WORD = /^[\p{Alphabetic}\p{N}]/u;
const wordAt = (s: string, i: number) => WORD.test(s.slice(i, i + 2));
const wordBefore = (s: string, i: number) => i > 0 && WORD.test(s.slice((s.codePointAt(i - 2) ?? 0) > 0xffff ? i - 2 : i - 1, i));

const MARKS: readonly [string, string][] = [
  ['__', 'u'],
  ['~~', 's'],
  ['_', 'em']
];

function starRun(s: string, i: number): number {
  let n = 0;
  while (n < 3 && s.charCodeAt(i + n) === STAR) n += 1;
  return n;
}

function starClose(scan: Scan, from: number, strong: boolean): [number, boolean] | null {
  const found = spotAt(scan, from, strong ? '**' : '*', (s) => starSpots(s, strong));
  if (found < 0) return null;
  const i = found >> 2;
  const other = (found & 1) !== 0;
  if (!(found & 2)) return [i, !other];
  return [other ? i + (strong ? 1 : 2) : i, true];
}

function padded(inner: string): boolean {
  return !inner || /^\s/u.test(inner) || inner.trimEnd().length < inner.length;
}

interface StarSpan {
  strong: boolean;
  end: number;
  even: boolean;
}

function starSpan(scan: Scan, i: number, strong: boolean): StarSpan | null {
  const start = i + (strong ? 2 : 1);
  const hit = starClose(scan, start, strong);
  if (!hit || padded(scan.s.slice(start, hit[0]))) return null;
  return { strong, end: hit[0], even: hit[1] };
}

function stars(scan: Scan, i: number): [string, number] | null {
  const n = starRun(scan.s, i);
  let pick: StarSpan | null = null;
  for (const strong of n === 3 ? [true, false] : [n === 2]) {
    const hit = starSpan(scan, i, strong);
    if (hit?.even) {
      pick = hit;
      break;
    }
    pick ??= hit;
  }
  if (!pick) return null;
  const [tag, len] = pick.strong ? ['strong', 2] : ['em', 1];
  return [`<${tag}>${innerHtml(scan, i + len, pick.end)}</${tag}>`, pick.end + len];
}

function emphasis(scan: Scan, i: number): [string, number] | null {
  const { s } = scan;
  if (s[i] === '*') return stars(scan, i);
  for (const [mark, tag] of MARKS) {
    if (!s.startsWith(mark, i)) continue;
    const start = i + mark.length;
    if (mark === '_' && wordBefore(s, i)) return null;
    const end = findClose(scan, start, mark);
    if (end < 0 || padded(s.slice(start, end))) return null;
    const after = end + mark.length;
    if (mark === '_' && wordAt(s, after)) return null;
    return [`<${tag}>${innerHtml(scan, start, end)}</${tag}>`, after];
  }
  return null;
}

export const TEXT_SIZES = ['xs', 'sm', 'lg', 'xl', '2xl'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const SIZE_LEVELS = ['xs', 'sm', '', 'lg', 'xl', '2xl'] as const;
export const SIZE_BASE = SIZE_LEVELS.indexOf('');
export const SPANS_MAX = 200;

export const SIZE_WORDS = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;

export function textSize(raw: string | null | undefined): TextSize | null {
  return TEXT_SIZES.find((s) => s === raw) ?? null;
}

export function sizeLevel(size: TextSize | null): number {
  return size ? SIZE_LEVELS.indexOf(size) : SIZE_BASE;
}

export function levelSize(level: number): TextSize | null {
  return textSize(SIZE_LEVELS[Math.min(SIZE_LEVELS.length - 1, Math.max(0, Math.round(level)))]);
}

export function sameSize(sizes: readonly (TextSize | null)[]): TextSize | null {
  const first = sizes[0] ?? null;
  return sizes.every((s) => s === first) ? first : null;
}

function sizeHead(s: string): TextSize | null {
  return TEXT_SIZES.find((size) => s.startsWith(`${size}|`)) ?? null;
}

function sized(scan: Scan, i: number): [string, number] | null {
  const { s } = scan;
  const size = sizeHead(s.slice(i + 1, i + 5));
  if (!size) return null;
  const start = i + size.length + 2;
  const end = spotAt(scan, start, '}', braceSpots);
  if (end < 0 || !s.slice(start, end).trim()) return null;
  return [`<span data-size="${size}">${innerHtml(scan, start, end)}</span>`, end + 1];
}

function bracketLink(scan: Scan, i: number): [string, number] | null {
  const { s } = scan;
  const close = findClose(scan, i + 1, ']');
  if (close < 0 || s[close + 1] !== '(') return null;
  const end = spotAt(scan, close + 1, ')', () => spots(s, (at, next) => (s[at] === ')' ? at : next[at + 1]!)));
  if (end < 0) return null;
  const target = s.slice(close + 2, end).trim();
  const label = innerHtml(scan, i + 1, close, false);
  const href = scan.links ? httpUrl(target) : null;
  if (!href) return [label, end + 1];
  return [`<a href="${escapeAll(href)}">${label || escapeAll(href)}</a>`, end + 1];
}

function wordEnd(scan: Scan, i: number): number {
  if (i < scan.word[0]) return scan.word[1];
  const rest = scan.s.slice(i);
  let end = rest.search(/[\s<>"]/u);
  if (end < 0) end = rest.length;
  const stop = i + end;
  while (end > 0 && ".,;:!?)'*_~".includes(rest[end - 1] ?? '')) end -= 1;
  scan.word = [stop, i + end];
  return i + end;
}

function bareLink(scan: Scan, i: number): [string, number] | null {
  const { s } = scan;
  if (!s.startsWith('https://', i) && !s.startsWith('http://', i)) return null;
  if (wordBefore(s, i)) return null;
  const end = wordEnd(scan, i);
  const words = s.slice(i, end);
  const href = httpUrl(words);
  if (!href) return null;
  return [`<a href="${escapeAll(href)}">${escapeAll(words)}</a>`, end];
}

function markAt(scan: Scan, i: number, c: string): [string, number] | null {
  if (c === 'h') return scan.links ? bareLink(scan, i) : null;
  if (scan.depth >= DEPTH_MAX) return null;
  if (c === '[') return bracketLink(scan, i);
  if (c === '{') return sized(scan, i);
  return c === '*' || c === '_' || c === '~' ? emphasis(scan, i) : null;
}

export function inline(s: string, links = true, depth = 0): string {
  const scan: Scan = { s, links, depth, spots: new Map(), word: [0, 0] };
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i] ?? '';
    if (c === '\\' && i + 1 < s.length && PUNCT.includes(s[i + 1] ?? '')) {
      out += escapeText(s[i + 1] ?? '');
      i += 2;
      continue;
    }
    const hit = markAt(scan, i, c);
    if (hit) {
      out += hit[0];
      i = hit[1];
      continue;
    }
    out += escapeText(c);
    i += 1;
  }
  return out;
}

type Open = { kind: 'p' | 'blockquote'; lines: string[] } | { kind: 'ul' | 'ol'; lines: string[] } | null;

function closeOpen(open: Open): string {
  if (!open) return '';
  if (open.kind === 'p') return `<p>${open.lines.join('<br>')}</p>`;
  if (open.kind === 'blockquote') return `<blockquote>${open.lines.join('<br>')}</blockquote>`;
  return `<${open.kind}>${open.lines.map((l) => `<li>${l}</li>`).join('')}</${open.kind}>`;
}

function pageHead(marks: string, words: string): string {
  const tag = marks.length <= 2 ? 'h2' : 'h3';
  return `<${tag}>${inline(words)}</${tag}>`;
}

function boldHead(marks: string, words: string): string {
  const inner = inline(words);
  const plain = !inner.includes('<') && inline(`**${words}**`) === `<strong>${inner}</strong>`;
  return `<p><strong${plain ? '' : ` data-head="${marks.length}"`}>${inner}</strong></p>`;
}

export function boldHeadsHtml(md: string): string {
  return markdownToHtml(md, boldHead);
}

export function markdownToHtml(md: string, headHtml = pageHead): string {
  if (!md.trim()) return '';
  let out = '';
  let open: Open = null;
  const push = (kind: 'p' | 'blockquote' | 'ul' | 'ol', line: string) => {
    const cur: Open = open;
    if (cur && cur.kind === kind) {
      cur.lines.push(line);
      return;
    }
    out += closeOpen(cur);
    open = { kind, lines: [line] };
  };
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      out += closeOpen(open);
      open = null;
      continue;
    }
    const head = /^(#{1,6}) +(.*)$/.exec(line);
    if (head && head[2]?.trim()) {
      out += closeOpen(open);
      open = null;
      out += headHtml(head[1] ?? '', head[2].trim());
      continue;
    }
    const quote = /^> ?(.*)$/.exec(line);
    if (quote && quote[1]?.trim()) {
      push('blockquote', inline(quote[1].trim()));
      continue;
    }
    const bullet = /^[-*+] (.*)$/.exec(line);
    if (bullet && bullet[1]?.trim()) {
      push('ul', inline(bullet[1].trim()));
      continue;
    }
    const numbered = /^\d{1,3}[.)] (.*)$/.exec(line);
    if (numbered && numbered[1]?.trim()) {
      push('ol', inline(numbered[1].trim()));
      continue;
    }
    push('p', inline(line));
  }
  return out + closeOpen(open);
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
      .replace(/[*_~[\]]/g, '') ?? '';
  const word = (WANTS[b.kind].title ? b.title : '') || first;
  return word ? `${kindWord(b.kind)} · ${word.slice(0, 40)}` : kindWord(b.kind);
}

type HNode = string | { tag: string; href: string; size: TextSize | null; head: number; kids: HNode[] };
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

function parseHtml(html: string): HNode[] {
  const root: HEl = { tag: '#root', href: '', size: null, head: -1, kids: [] };
  const stack: HEl[] = [root];
  let skip = 0;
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
      kids: []
    };
    top.kids.push(el);
    if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(m[3] ?? '')) stack.push(el);
  }
  return root.kids;
}

const MD_MARKS: Record<string, string> = { i: '*', em: '*', u: '__', s: '~~', strike: '~~', del: '~~' };

function wrapMark(mark: string, inner: string, end = mark): string {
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
  if (bold === 'line') return inlineMd(n.kids, sized, 'mark');
  if (bold === 'done') return inlineMd(n.kids, sized, 'done');
  return wrapMark('**', inlineMd(n.kids, sized, n.head < 0 ? 'mark' : 'done'));
}

function inlineMd(nodes: HNode[], sized = false, bold: Bold = 'mark'): string {
  let out = '';
  for (const n of nodes) {
    if (typeof n === 'string') {
      const text = n
        .replace(/\u200b/g, '')
        .replace(/\u00a0/g, ' ')
        .replace(/[\t\n\r]+/g, ' ')
        .replace(/\{(?=(?:xs|sm|lg|xl|2xl)\|)/g, '\\{');
      out += sized ? text.replace(/\}/g, '\\}') : text;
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
    const inner = inlineMd(n.kids, sized || (n.tag === 'span' && n.size !== null), bold);
    const mark = MD_MARKS[n.tag];
    if (mark) out += wrapMark(mark, inner);
    else if (n.tag === 'span' && n.size) out += wrapMark(`{${n.size}|`, inner, '}');
    else if (n.tag === 'a') {
      const href = httpUrl(n.href);
      out += href && inner.trim() ? `[${inner.trim()}](${href})` : inner;
    } else if (BLOCK_TAGS.has(n.tag)) out += ` ${inner} `;
    else out += inner;
  }
  return out;
}

type MdBlock = { kind: 'p' | 'h2' | 'h3' | 'ul' | 'ol' | 'quote'; lines: string[] };

function linesOf(s: string): string[] {
  return s
    .split('\n')
    .map((l) => l.replace(/ {2,}/g, ' ').trim())
    .filter(Boolean);
}

function mdBlocks(nodes: HNode[], out: MdBlock[]): MdBlock[] {
  let run: HNode[] = [];
  const flush = () => {
    const lines = linesOf(inlineMd(run));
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
      const lines = n.kids.flatMap((k) => (typeof k !== 'string' && k.tag === 'li' ? [linesOf(inlineMd(k.kids)).join(' ')] : linesOf(inlineMd([k]))));
      const items = lines.filter(Boolean);
      if (items.length) out.push({ kind: n.tag, lines: items });
    } else if (/^h[1-6]$/.test(n.tag)) {
      const text = linesOf(inlineMd(n.kids)).join(' ');
      if (text) out.push({ kind: Number(n.tag[1]) <= 2 ? 'h2' : 'h3', lines: [text] });
    } else if (n.tag === 'blockquote') {
      const lines = linesOf(inlineMd(n.kids));
      if (lines.length) out.push({ kind: 'quote', lines });
    } else if (n.kids.some((k) => typeof k !== 'string' && BLOCK_TAGS.has(k.tag))) mdBlocks(n.kids, out);
    else {
      const level = headLevel(n.kids);
      const lines = linesOf(inlineMd(n.kids, false, level ? 'line' : 'mark'));
      if (lines.length) out.push({ kind: 'p', lines: level ? lines.map((l, i) => (i && !l.includes('**') ? `**${l}**` : `${'#'.repeat(level)} ${l}`)) : lines });
    }
  }
  flush();
  return out;
}

export function htmlToMarkdown(html: string): string {
  return mdBlocks(parseHtml(html), [])
    .map((b) => {
      if (b.kind === 'h2') return `## ${b.lines[0]}`;
      if (b.kind === 'h3') return `### ${b.lines[0]}`;
      if (b.kind === 'ul') return b.lines.map((l) => `- ${l}`).join('\n');
      if (b.kind === 'ol') return b.lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
      if (b.kind === 'quote') return b.lines.map((l) => `> ${l}`).join('\n');
      return b.lines.join('\n');
    })
    .join('\n\n');
}

export function capLines(s: string, max: number): string {
  return [...s.replace(/\r\n?/g, '\n').replace(/\t/g, ' ')].slice(0, max).join('');
}

export function capText(s: string, max: number): string {
  return [...s.replace(/[\r\n]+/g, ' ')].slice(0, max).join('');
}

export interface Gap {
  before: string;
  line: string;
  after: string;
}

export function fitGap(text: string, gap: Gap): string {
  const sizeWith = (cut: string) => htmlToMarkdown(gap.before + escapeAll(cut).split('\n').join(gap.line) + gap.after).length;
  const whole = fitInsert('', 0, 0, text, Math.max(0, MD_MAX - sizeWith('')));
  if (!whole || sizeWith(whole) <= MD_MAX) return whole;
  let low = 0;
  let high = whole.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (sizeWith(whole.slice(0, mid)) <= MD_MAX) low = mid;
    else high = mid - 1;
  }
  return fitInsert('', 0, 0, whole, low);
}
