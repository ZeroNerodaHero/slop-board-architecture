import { type AboutBlock, colsOf, gridded, type Rect, usedRows, withBox } from './about-blocks.ts';

export const PRESET_SLOTS = 3;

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

function presetOfRaw(raw: unknown): PresetDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const doc = raw as { cols?: unknown; pcols?: unknown; blocks?: unknown };
  if (!Array.isArray(doc.blocks)) return null;
  return { cols: colsOf(doc.cols), ...(typeof doc.pcols === 'number' && { pcols: doc.pcols }), blocks: (doc.blocks as AboutBlock[]).map(withBox) };
}

export function slotsOf(raw: unknown): PresetSlots {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { slots?: unknown }).slots) ? (raw as { slots: unknown[] }).slots : [];
  return Array.from({ length: PRESET_SLOTS }, (_, i) => presetOfRaw(list[i]));
}

export function presetWord(i: number): string {
  return `preset ${i + 1}`;
}

export function presetSnap(doc: PresetDoc): Snap {
  const cols = colsOf(doc.cols);
  return { cols, blocks: gridded(doc.blocks, cols).map((b) => ({ ...b, items: b.items.map((it) => ({ ...it })) })) };
}

export function thumbOf(doc: PresetDoc): Thumb {
  const { cols, blocks } = presetSnap(doc);
  return {
    cols,
    rows: Math.max(1, Math.ceil(cols / 2), usedRows(blocks)),
    rects: blocks.map(({ col, row, w, h }) => ({ col, row, w, h }))
  };
}

export function pushed<T>(list: readonly T[], item: T, max: number): T[] {
  return [...list, item].slice(-max);
}

export function stepped<T>(from: readonly T[], to: readonly T[], now: T, max: number): { from: T[]; to: T[]; next: T } | null {
  const next = from[from.length - 1];
  if (next === undefined) return null;
  return { from: from.slice(0, -1), to: pushed(to, now, max), next };
}
