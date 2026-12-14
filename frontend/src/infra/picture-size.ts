import type { CSSProperties } from 'react';

export type PictureSize = readonly [width: number, height: number];
export type PictureSizes = Readonly<Record<string, PictureSize>>;

const MAX_SIDE = 16_384;

export const FALLBACK_SIZE: PictureSize = [4, 3];

function side(x: unknown): number | null {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= MAX_SIDE ? x : null;
}

export function sizeOf(raw: unknown): PictureSize | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const w = side(raw[0]);
  const h = side(raw[1]);
  return w !== null && h !== null ? [w, h] : null;
}

export function sizesOf(raw: unknown): PictureSizes | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, PictureSize> = {};
  for (const [id, value] of Object.entries(raw)) {
    const size = sizeOf(value);
    if (id && size) out[id] = size;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function withSize(sizes: PictureSizes | undefined, id: string, w: unknown, h: unknown): PictureSizes | undefined {
  const size = sizeOf([w, h]);
  return size ? { ...sizes, [id]: size } : sizes;
}

export function fitSize(size: PictureSize | null | undefined, max: PictureSize, fallback: PictureSize = FALLBACK_SIZE): PictureSize {
  const [w, h] = size ?? fallback;
  const scale = Math.min(max[0] / w, max[1] / h, size ? 1 : Infinity);
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

export type BoxShape = { size?: PictureSize | null; max?: PictureSize; fallback?: PictureSize; wide?: boolean };

export function boxStyle({ size, max, fallback, wide }: BoxShape): CSSProperties | undefined {
  if (!max) return undefined;
  const [w, h] = fitSize(size, max, fallback);
  if (wide) return { width: '100%', aspectRatio: `${Math.max(w / h, max[0] / max[1])}` };
  return { width: w, maxWidth: '100%', aspectRatio: `${w} / ${h}` };
}

export async function measurePicture(blob: Blob): Promise<PictureSize | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(blob);
    const size = sizeOf([bitmap.width, bitmap.height]);
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}
