import { AVATAR_SIZE, BG, BOW, CLOTHES, HAIR, OUTLINE, REGION_MAP, SKIN, WHITE } from '../shared-components/avatar-data.ts';

export function faceHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgbOf = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

function paletteFor(key: string): Uint32Array {
  const h = faceHash(key);
  const colors = [OUTLINE, SKIN[h & 0xf]!, HAIR[(h >> 4) & 0xf]!, WHITE, BOW, CLOTHES[(h >> 8) & 0xf]!, BG[(h >> 12) & 0xf]!];
  return new Uint32Array(Uint8Array.from(colors.flatMap((hex) => [...rgbOf(hex), 255])).buffer);
}

export const faceKey = (name: string) => name.trim().toLowerCase();

export function paintFace(ctx: CanvasRenderingContext2D, key: string) {
  const palette = paletteFor(key);
  const img = ctx.createImageData(AVATAR_SIZE, AVATAR_SIZE);
  const pixels = new Uint32Array(img.data.buffer);
  for (let i = 0; i < pixels.length; i++) pixels[i] = palette[REGION_MAP.charCodeAt(i) - 48]!;
  ctx.putImageData(img, 0, 0);
}
