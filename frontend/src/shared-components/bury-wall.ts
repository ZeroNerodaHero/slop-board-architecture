import { createElement as el, type ReactElement, useCallback, useEffect, useState } from 'react';

import { faceHash, mulberry32 } from '../infra/generated-face.ts';
import { AVATAR_SIZE, BG, BOW, CLOTHES, HAIR, OUTLINE, REGION_MAP, SKIN, WHITE } from './avatar-data.ts';

const N = AVATAR_SIZE;
const STRIPE = 14;
const OUTLINE_PX = 3;
const STAMPS = 16;
const CUT = 7;
const KEPT_FIGURES = 32;

export type BuryPal = readonly [skin: number, hair: number, clothes: number, bg: number];

export type BuryItem = { x: number; y: number; flip: boolean; pal: BuryPal; z: number };

export type BuryLayout = { size: number; items: BuryItem[] };

type Paint = (ctx: CanvasRenderingContext2D, dpr: number, w: number, h: number) => void;

export function rgbOf(hex: string): [number, number, number] {
  const raw = hex.trim().replace(/^#/, '');
  const full = raw.length === 3 ? [...raw].map((c) => c + c).join('') : raw;
  const at = (i: number) => {
    const n = parseInt(full.slice(i, i + 2), 16);
    return Number.isNaN(n) ? 0 : n;
  };
  return [at(0), at(2), at(4)];
}

export function shade(hex: string, f: number): string {
  const m = (v: number) => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f);
  const [r, g, b] = rgbOf(hex);
  return 'rgb(' + m(r) + ',' + m(g) + ',' + m(b) + ')';
}

export function hue(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255) as [number, number, number];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx === mn) return 0;
  const d = mx - mn;
  const turn = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return turn * 60;
}

export function pastel(hex: string): string {
  return 'hsl(' + ((hue(hex) + 180) % 360) + ' 70% 80%)';
}

function randPal(rnd: () => number): BuryPal {
  return [(rnd() * 16) | 0, (rnd() * 16) | 0, (rnd() * 16) | 0, (rnd() * 16) | 0];
}

export function buryLayout(w: number, h: number, seed: string): BuryLayout {
  const rnd = mulberry32(faceHash('banner:' + seed));
  const size = Math.round(128 * (h / 112));
  const n = Math.max(3, Math.round((w * 112) / h / 110));
  const slot = w / n;
  const items: BuryItem[] = [];
  for (let i = 0; i < n; i++) {
    const x = i * slot + (slot - size) / 2 + (rnd() - 0.5) * slot * 0.35;
    const y = h - size * (0.72 + rnd() * 0.42);
    const flip = rnd() < 0.5;
    const pal = randPal(rnd);
    items.push({ x, y, flip, pal, z: rnd() });
  }
  items.sort((a, b) => a.z - b.z);
  return { size, items };
}

export function buryMarkPal(seed: string): BuryPal {
  return randPal(mulberry32(faceHash('icon:' + seed)));
}

let outsideMask: Uint8Array | null = null;

function outside(): Uint8Array {
  if (outsideMask) return outsideMask;
  const mask = new Uint8Array(N * N);
  const stack: number[] = [];
  for (let i = 0; i < N; i++) stack.push(i, (N - 1) * N + i, i * N, i * N + N - 1);
  while (stack.length) {
    const p = stack.pop()!;
    if (mask[p] || REGION_MAP[p] !== '6') continue;
    mask[p] = 1;
    const x = p % N;
    const y = (p / N) | 0;
    if (x > 0) stack.push(p - 1);
    if (x < N - 1) stack.push(p + 1);
    if (y > 0) stack.push(p - N);
    if (y < N - 1) stack.push(p + N);
  }
  outsideMask = mask;
  return mask;
}

let regionsKept: Uint8Array | null = null;

function regions(): Uint8Array {
  if (regionsKept) return regionsKept;
  const cut = outside();
  regionsKept = Uint8Array.from(REGION_MAP, (c, i) => (cut[i] ? CUT : Number(c)));
  return regionsKept;
}

export function buryPixels(pal: BuryPal): Uint8ClampedArray {
  const bg = rgbOf(BG[pal[3]]!);
  const colors = [rgbOf(OUTLINE), rgbOf(SKIN[pal[0]]!), rgbOf(HAIR[pal[1]]!), rgbOf(WHITE), rgbOf(BOW), rgbOf(CLOTHES[pal[2]]!), bg, bg];
  const table = new Uint32Array(Uint8Array.from(colors.flatMap((rgb, region) => [...rgb, region === CUT ? 0 : 255])).buffer);
  const at = regions();
  const data = new Uint32Array(N * N);
  for (let i = 0; i < data.length; i++) data[i] = table[at[i]!]!;
  return new Uint8ClampedArray(data.buffer);
}

function surface(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const cutouts = new Map<string, HTMLCanvasElement>();

function cutout(pal: BuryPal): HTMLCanvasElement | null {
  const key = pal.join(',');
  const kept = cutouts.get(key);
  if (kept) return kept;
  const c = surface(N, N);
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(N, N);
  img.data.set(buryPixels(pal));
  ctx.putImageData(img, 0, 0);
  if (cutouts.size >= KEPT_FIGURES) cutouts.delete(cutouts.keys().next().value!);
  cutouts.set(key, c);
  return c;
}

function silhouette(figure: HTMLCanvasElement, d: number, color: string, crisp: boolean): HTMLCanvasElement | null {
  if (d <= 0) return null;
  const canvas = surface(d, d);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = !crisp;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(figure, 0, 0, d, d);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, d, d);
  return canvas;
}

function drawBury(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  src: HTMLCanvasElement,
  x: number,
  y: number,
  size: number,
  flip: boolean,
  crisp: boolean,
  outline: HTMLCanvasElement | null = null
) {
  const d = Math.round(size * dpr);
  if (d <= 0) return;
  ctx.save();
  ctx.translate(Math.round((x + size / 2) * dpr), Math.round((y + size / 2) * dpr));
  if (flip) ctx.scale(-1, 1);
  ctx.imageSmoothingEnabled = !crisp;
  ctx.imageSmoothingQuality = 'high';
  if (outline) {
    const o = Math.round(OUTLINE_PX * dpr);
    for (const [dx, dy] of rim(o)) ctx.drawImage(outline, -d / 2 + dx, -d / 2 + dy);
  }
  ctx.drawImage(src, -d / 2, -d / 2, d, d);
  ctx.restore();
}

export function stamps(o: number): [number, number][] {
  return Array.from({ length: STAMPS }, (_, a) => {
    const ang = (a / STAMPS) * Math.PI * 2;
    return [Math.round(Math.cos(ang) * o), Math.round(Math.sin(ang) * o)];
  });
}

const rims = new Map<number, [number, number][]>();

function rim(o: number): [number, number][] {
  const kept = rims.get(o) ?? stamps(o);
  rims.set(o, kept);
  return kept;
}

export function paintBuryWall(ctx: CanvasRenderingContext2D, dpr: number, w: number, h: number, color: string, seed: string) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w * dpr, h * dpr);
  ctx.save();
  ctx.fillStyle = shade(color, -0.14);
  const sw = STRIPE * dpr;
  ctx.beginPath();
  for (let x = -h * dpr; x < w * dpr + h * dpr; x += sw * 2) {
    ctx.moveTo(x, h * dpr);
    ctx.lineTo(x + h * dpr, 0);
    ctx.lineTo(x + h * dpr + sw, 0);
    ctx.lineTo(x + sw, h * dpr);
  }
  ctx.fill();
  ctx.restore();
  const { size, items } = buryLayout(w, h, seed);
  const px = size * dpr;
  const crisp = px % N === 0 || N % px === 0;
  let outline: HTMLCanvasElement | null = null;
  for (const it of items) {
    const src = cutout(it.pal);
    if (!src) continue;
    outline ??= silhouette(src, Math.round(px), color, crisp);
    drawBury(ctx, dpr, src, it.x, it.y, size, it.flip, crisp, outline);
  }
}

export function paintBuryMark(ctx: CanvasRenderingContext2D, dpr: number, w: number, h: number, color: string, seed: string) {
  ctx.fillStyle = pastel(color);
  ctx.fillRect(0, 0, w * dpr, h * dpr);
  const src = cutout(buryMarkPal(seed));
  if (src) drawBury(ctx, dpr, src, -w * 0.6, -w * 0.62, w * 2, false, true);
}

export type BuryBox = { w: number; h: number };

type Draw = (w: number, h: number) => void;

const draws = new Map<Element, Draw>();
let sizesKept: ResizeObserver | null = null;

function sizes(): ResizeObserver {
  sizesKept ??= new ResizeObserver((seen) => {
    const sized = seen.map(({ target }) => [target, target.clientWidth, target.clientHeight] as const);
    for (const [target, w, h] of sized) draws.get(target)?.(w, h);
  });
  return sizesKept;
}

function drawSized(canvas: Element, draw: Draw): () => void {
  draws.set(canvas, draw);
  sizes().observe(canvas);
  return () => {
    sizes().unobserve(canvas);
    draws.delete(canvas);
  };
}

let easel: OffscreenCanvas | null = null;

function drawFinished(canvas: HTMLCanvasElement, draw: (ctx: CanvasRenderingContext2D) => void) {
  if (!canvas.width || !canvas.height) return;
  if (typeof OffscreenCanvas !== 'undefined') easel ??= new OffscreenCanvas(1, 1);
  const away = easel?.getContext('2d') as CanvasRenderingContext2D | null | undefined;
  const shown = away ? canvas.getContext('bitmaprenderer') : null;
  if (easel && away && shown) {
    easel.width = canvas.width;
    easel.height = canvas.height;
    draw(away);
    shown.transferFromImageBitmap(easel.transferToImageBitmap());
    return;
  }
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
}

function BuryCanvas({ fallback, color, className, paint, box }: { fallback: string; color: string; className?: string; paint: Paint; box?: BuryBox }): ReactElement {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const bw = box?.w;
  const bh = box?.h;
  useEffect(() => {
    if (!canvas) return;
    return drawSized(canvas, (w, h) => {
      if (!w || !h) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      drawFinished(canvas, (ctx) => {
        if (bw && bh) paint(ctx, (dpr * w) / bw, bw, bh);
        else paint(ctx, dpr, w, h);
      });
    });
  }, [canvas, paint, bw, bh]);
  return el('canvas', {
    ref: setCanvas,
    'aria-hidden': true,
    'data-fallback': fallback,
    className,
    style: { imageRendering: 'pixelated', backgroundColor: color }
  });
}

export function BuryWall({ color, seed, box, className }: { color: string; seed: string; box?: BuryBox; className?: string }): ReactElement {
  const paint = useCallback<Paint>((ctx, dpr, w, h) => paintBuryWall(ctx, dpr, w, h, color, seed), [color, seed]);
  return el(BuryCanvas, { fallback: 'bury-wall', color, className, paint, box });
}

export function BuryMark({ color, seed, className }: { color: string; seed: string; className?: string }): ReactElement {
  const paint = useCallback<Paint>((ctx, dpr, w, h) => paintBuryMark(ctx, dpr, w, h, color, seed), [color, seed]);
  return el(BuryCanvas, { fallback: 'bury', color: pastel(color), className, paint });
}
