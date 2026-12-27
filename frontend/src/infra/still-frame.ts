import { backgroundMoves, fileInCache, movesAt, movesInCache, movingBytes } from './moving-pictures.ts';

type Styles = Record<string, string>;
export type Undo = () => void;
export type Hold = (el: HTMLElement, src: string, wanted: () => boolean) => Promise<Undo | null>;

const WEBKIT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const BLINK = !WEBKIT && /Chrom/i.test(globalThis.navigator?.userAgent ?? '');
const MOST_PIXELS = 1_500_000;
const SMALL = 24;
const NEAR = 8;
const LOOKS_MS = [0, 150, 450];
const TRIES = 2;
const BREATH_MS = 20;
const ROOM = 2_000_000;
const LEAST_ROOM = 330_000;
const BACK_ON_PAGE_MS = 1000;
const ARRIVES_MS = [0, 300, 1000, 3000, 10_000];
const LAST_URL = /(?:, )?url\("([^"]+)"\)$/;

export function backgroundOf(image: string): { src: string; over: string } | null {
  const src = LAST_URL.exec(image)?.[1];
  return src ? { src, over: image.replace(LAST_URL, '') || 'none' } : null;
}

export const isPicture = (el: Element): el is HTMLImageElement => el instanceof HTMLImageElement;

export function sourceOf(el: HTMLElement): string {
  if (isPicture(el)) return el.complete && el.naturalWidth > 0 ? el.currentSrc : '';
  return backgroundOf(getComputedStyle(el).backgroundImage)?.src ?? '';
}

export function wear(el: HTMLElement, styles: Styles): Undo {
  const worn = Object.entries(styles).map(([name, value]) => {
    const was = el.style.getPropertyValue(name);
    el.style.setProperty(name, value);
    return [name, was, el.style.getPropertyValue(name)] as const;
  });
  return () => {
    for (const [name, was, now] of worn) if (el.style.getPropertyValue(name) === now) el.style.setProperty(name, was);
  };
}

const pixels = (img: HTMLImageElement) => img.naturalWidth * img.naturalHeight;
const isHeavy = (size: number) => WEBKIT && size > MOST_PIXELS;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function loaded(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function drawn(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.getContext('2d', { willReadFrequently: true })?.drawImage(source, 0, 0, width, height);
  return canvas;
}

const marks = (source: CanvasImageSource): string => drawn(source, SMALL, SMALL).getContext('2d')?.getImageData(0, 0, SMALL, SMALL).data.join() ?? '';

async function marksNow(img: HTMLImageElement): Promise<string> {
  const now = await createImageBitmap(img);
  const seen = marks(now);
  now.close();
  return seen;
}

export function isPlain(pixels: string): boolean {
  const all = pixels.split(',').map(Number);
  return all.every((one, i) => Math.abs(one - (all[i % 4] ?? 0)) <= NEAR);
}

async function leftFirstFrame(img: HTMLImageElement, wanted: () => boolean): Promise<boolean | null> {
  const heavy = isHeavy(pixels(img));
  let first = heavy ? undefined : marks(img);
  const moved = async () => {
    first ??= marks(img);
    return (await marksNow(img)) !== first;
  };
  for (const ms of LOOKS_MS) {
    await wait(ms);
    if (!wanted()) return null;
    if (await (heavy ? inTurn(pixels(img), async () => wanted() && (await moved())) : moved())) return true;
  }
  return wanted() ? false : null;
}

type Take = { canvas: HTMLCanvasElement; seen: string; smaller: boolean };
type Copy = { url: string; seen: string; smaller: boolean };

async function takeOf(img: HTMLImageElement): Promise<Take> {
  const now = await createImageBitmap(img);
  const scale = Math.min(1, Math.sqrt(MOST_PIXELS / (now.width * now.height)));
  const canvas = drawn(now, Math.round(now.width * scale), Math.round(now.height * scale));
  now.close();
  return { canvas, seen: marks(canvas), smaller: scale < 1 };
}

const free = (take: Take | null) => take && (take.canvas.width = 0);

async function copyOf(take: Take): Promise<Copy> {
  const blob = await new Promise<Blob | null>((done) => take.canvas.toBlob(done));
  free(take);
  if (!blob) throw new Error('no copy');
  const url = URL.createObjectURL(blob);
  await loaded(url);
  return { url, seen: take.seen, smaller: take.smaller };
}

async function withCachedFile<T>(src: string, use: (img: HTMLImageElement) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(await fileInCache(src));
  try {
    return await use(await loaded(url));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function onPage(src: string): HTMLImageElement | null {
  const img = new Image();
  img.loading = 'lazy';
  img.src = src;
  return img.complete && img.naturalWidth > 0 ? img : null;
}

async function onceOnPage(src: string, wanted: () => boolean): Promise<HTMLImageElement | null> {
  for (const ms of ARRIVES_MS) {
    if (ms) await wait(ms);
    const img = wanted() ? onPage(src) : null;
    if (img || !wanted()) return img;
  }
  return null;
}

let taken = 0;
let waiting: (() => void)[] = [];

async function inTurn<T>(size: number, work: () => Promise<T>): Promise<T> {
  const room = Math.min(ROOM, Math.max(size, LEAST_ROOM));
  while (taken + room > ROOM) await new Promise<void>((go) => waiting.push(go));
  taken += room;
  try {
    if (isHeavy(size)) await wait(BREATH_MS);
    return await work();
  } finally {
    taken -= room;
    const next = waiting;
    waiting = [];
    for (const go of next) go();
  }
}

const drop = ({ url }: Copy) => URL.revokeObjectURL(url);

function put(el: HTMLElement, copy: Copy): Undo {
  const { width, height, backgroundImage } = getComputedStyle(el);
  const over = backgroundOf(backgroundImage)?.over ?? 'none';
  const undo = wear(el, isPicture(el) ? { content: `url("${copy.url}")`, ...(copy.smaller && { width, height }) } : { 'background-image': `${over === 'none' ? '' : `${over}, `}url("${copy.url}")` });
  return () => {
    undo();
    drop(copy);
  };
}

async function wearCopy(el: HTMLElement, img: HTMLImageElement, wanted: () => boolean): Promise<Undo | null> {
  const heavy = isHeavy(pixels(img));
  let next = wanted() ? await takeOf(img) : null;
  for (let left = heavy ? 1 : TRIES; next && wanted(); left -= 1) {
    const copy = await copyOf(next);
    if (!WEBKIT && isPlain(copy.seen)) {
      drop(copy);
      return null;
    }
    if (heavy) await wait(BREATH_MS);
    next = WEBKIT && wanted() ? await takeOf(img) : null;
    const late = next && next.seen !== copy.seen ? next : null;
    if (!late || !wanted()) free(next);
    if (!wanted() || (late && left > 1)) {
      drop(copy);
      continue;
    }
    const worn = [put(el, copy)];
    let on = true;
    const catchUp = async () => {
      if (!late) return;
      if (!on) return free(late);
      const rested = await copyOf(late);
      if (on) worn.unshift(put(el, rested));
      else drop(rested);
    };
    if (late) inTurn(pixels(img), catchUp).catch(() => undefined);
    return () => {
      on = false;
      for (const undo of worn) undo();
    };
  }
  return null;
}

async function holdPicture(img: HTMLImageElement, src: string, wanted: () => boolean): Promise<Undo | null> {
  if (!(await movesAt(src, () => (WEBKIT ? leftFirstFrame(img, wanted) : movesInCache(src))))) return null;
  return inTurn(pixels(img), () => wearCopy(img, img, wanted));
}

async function holdShownBackground(el: HTMLElement, src: string, wanted: () => boolean): Promise<Undo | null> {
  const img = await onceOnPage(src, wanted);
  if (!img || !(await backgroundMoves(src, () => leftFirstFrame(img, wanted)))) return null;
  const undo = await inTurn(pixels(img), () => wearCopy(el, img, wanted));
  return (
    undo &&
    (() => {
      undo();
      setTimeout(() => img.removeAttribute('src'), BACK_ON_PAGE_MS);
    })
  );
}

async function holdCachedBackground(el: HTMLElement, src: string, wanted: () => boolean): Promise<Undo | null> {
  if (!(await backgroundMoves(src, () => movingBytes(src)))) return null;
  return inTurn(ROOM, async () => (wanted() ? withCachedFile(src, (img) => wearCopy(el, img, wanted)) : null));
}

export const holdCopy: Hold = (el, src, wanted) => (isPicture(el) ? holdPicture : WEBKIT ? holdShownBackground : holdCachedBackground)(el as HTMLImageElement, src, wanted);

export const holdFrame: Hold | null = WEBKIT || BLINK ? holdCopy : null;
