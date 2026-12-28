import type { AboutBlock } from './about-blocks.ts';
import type { PresetDoc, PresetSlots } from './about-presets.ts';
import { colsOf, withBox } from './about-shape.ts';

export const PRESET_SLOTS = 3;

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
