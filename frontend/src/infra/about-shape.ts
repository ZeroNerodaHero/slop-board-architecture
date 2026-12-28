import type { AboutBlock, AboutPage } from './about-blocks.ts';

export const BLOCK_KINDS = ['heading', 'text', 'panel', 'image', 'gallery', 'buttons', 'socials', 'schedule', 'clip', 'sound', 'stats', 'quote', 'divider'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];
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
export const PAD_DEFAULT = 12;
export const COLOR_KEYS = ['accent', 'paint', 'ink', 'edge', 'tint', 'from', 'to'] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];
export const GRID_PRESETS = { small: 8, normal: 16, large: 32 } as const;
export type GridPreset = keyof typeof GRID_PRESETS;
export const NEW_COLS = GRID_PRESETS.normal;
export const BLOCKS_MAX = 60;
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
