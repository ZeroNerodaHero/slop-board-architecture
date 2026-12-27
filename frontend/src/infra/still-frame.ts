import { backgroundMoves, fileInCache, movesAt, movesInCache } from './moving-pictures.ts';

type Styles = Record<string, string>;
export type Undo = () => void;
export type Hold = (el: HTMLElement, src: string, wanted: () => boolean) => Promise<Undo | null>;

const WEBKIT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const BLINK = !WEBKIT && /Chrom/i.test(globalThis.navigator?.userAgent ?? '');
const MOST_PIXELS = 1_500_000;
const SMALL = 24;
const NEAR = 8;
const LOOKS_MS = [0, 150, 450];
const TRIES = 3;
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
  const first = marks(img);
  for (const ms of LOOKS_MS) {
    await wait(ms);
    if (!wanted()) return null;
    if ((await marksNow(img)) !== first) return true;
  }
  return false;
}

async function copyOf(img: HTMLImageElement): Promise<{ url: string; seen: string; smaller: boolean }> {
  const now = await createImageBitmap(img);
  const scale = Math.min(1, Math.sqrt(MOST_PIXELS / (now.width * now.height)));
  const canvas = drawn(now, Math.round(now.width * scale), Math.round(now.height * scale));
  const seen = marks(now);
  now.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
  canvas.width = 0;
  if (!blob) throw new Error('no copy');
  const url = URL.createObjectURL(blob);
  await loaded(url);
  return { url, seen, smaller: scale < 1 };
}

async function withCachedFile<T>(src: string, use: (img: HTMLImageElement) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(await fileInCache(src));
  try {
    return await use(await loaded(url));
  } finally {
    URL.revokeObjectURL(url);
  }
}

let lane: Promise<unknown> = Promise.resolve();

async function wearCopy(el: HTMLElement, img: HTMLImageElement, wanted: () => boolean): Promise<Undo | null> {
  for (let left = TRIES; left > 0 && wanted(); left -= 1) {
    const { url, seen, smaller } = await copyOf(img);
    const empty = (!WEBKIT || img !== el) && isPlain(seen);
    if (empty || !wanted() || (WEBKIT && left > 1 && (await marksNow(img)) !== seen)) {
      URL.revokeObjectURL(url);
      if (empty) return null;
      continue;
    }
    const css = getComputedStyle(el);
    const { width, height } = css;
    const over = backgroundOf(css.backgroundImage)?.over ?? 'none';
    const undo = wear(el, isPicture(el) ? { content: `url("${url}")`, ...(smaller && { width, height }) } : { 'background-image': `${over === 'none' ? '' : `${over}, `}url("${url}")` });
    return () => {
      undo();
      URL.revokeObjectURL(url);
    };
  }
  return null;
}

export const holdCopy: Hold = async (el, src, wanted) => {
  const moves = isPicture(el) ? movesAt(src, () => (WEBKIT ? leftFirstFrame(el, wanted) : movesInCache(src))) : backgroundMoves(src);
  if (!(await moves)) return null;
  const turn = lane.then(() => {
    if (!wanted()) return null;
    return isPicture(el) ? wearCopy(el, el, wanted) : withCachedFile(src, (img) => wearCopy(el, img, wanted));
  });
  lane = turn.catch(() => undefined);
  return turn;
};

export const holdFrame: Hold | null = WEBKIT || BLINK ? holdCopy : null;
