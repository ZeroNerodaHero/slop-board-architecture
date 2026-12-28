import { type AboutBlock, BLOCK_KINDS, colsOf, gridded, isBlank, type Rect, usedRows } from './about-blocks.ts';
import { PRESET_SLOTS } from './about-slots.ts';

export { PRESET_SLOTS, slotsOf } from './about-slots.ts';

export const PRESET_NOT_SAVED = 'preset not saved';
export const PRESET_NOT_CLEARED = 'preset not cleared';

export interface PresetDoc {
  cols: number;
  pcols?: number;
  blocks: AboutBlock[];
}

export type PresetSlots = readonly (PresetDoc | null)[];

export interface Snap {
  blocks: AboutBlock[];
  cols: number;
}

export interface Thumb {
  cols: number;
  rows: number;
  rects: Rect[];
}

export const EMPTY_PRESETS: PresetSlots = Array.from({ length: PRESET_SLOTS }, () => null);

export function presetWord(i: number): string {
  return `preset ${i + 1}`;
}

export function asksToReplace(slots: PresetSlots, i: number): boolean {
  return Boolean(slots[i]);
}

export function presetSnap(doc: PresetDoc): Snap {
  const cols = colsOf(doc.cols);
  return { cols, blocks: gridded(doc.blocks, cols).map((b) => ({ ...b })) };
}

export function thumbOf(doc: PresetDoc): Thumb {
  const cols = colsOf(doc.cols);
  const blocks = gridded(doc.blocks, cols);
  return {
    cols,
    rows: Math.max(1, Math.ceil(cols / 2), usedRows(blocks)),
    rects: blocks.map(({ col, row, w, h }) => ({ col, row, w, h }))
  };
}

const TEXTS = ['id', 'fill', 'font', 'align', 'title', 'sub', 'md', 'href'] as const;
const KINDS: ReadonlySet<string> = new Set(BLOCK_KINDS);

function whole(b: unknown): b is AboutBlock {
  if (!b || typeof b !== 'object') return false;
  const o = b as Record<string, unknown>;
  return (
    typeof o.kind === 'string' &&
    KINDS.has(o.kind) &&
    TEXTS.every((k) => typeof o[k] === 'string') &&
    typeof o.file === 'number' &&
    typeof o.bg === 'number'
  );
}

export interface Live {
  cols: number;
  rows: number;
  blocks: AboutBlock[];
}

export function liveOf(doc: PresetDoc, socials: number): Live | null {
  try {
    if (!Array.isArray(doc.blocks) || !doc.blocks.every(whole)) return null;
    const { cols, blocks } = presetSnap(doc);
    const shown = blocks.filter((b) => !isBlank(b, socials));
    if (shown.length === 0) return null;
    return { cols, rows: usedRows(shown), blocks: shown };
  } catch {
    return null;
  }
}

export function pushed<T>(list: readonly T[], item: T, max: number): T[] {
  return [...list, item].slice(-max);
}

export function stepped<T>(from: readonly T[], to: readonly T[], now: T, max: number): { from: T[]; to: T[]; next: T } | null {
  const next = from[from.length - 1];
  if (next === undefined) return null;
  return { from: from.slice(0, -1), to: pushed(to, now, max), next };
}
