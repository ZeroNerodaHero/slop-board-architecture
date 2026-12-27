import { isAnimated } from './animated.ts';

const HEAD_BYTES = 64;
const MOST_KNOWN = 500;
const known = new Map<string, boolean>();
const asking = new Map<string, Promise<boolean | null>>();

const needsAll = (b: Uint8Array) => b[0] === 0x47 || b[0] === 0x89;

async function fromCache(src: string): Promise<Response> {
  const res = await fetch(src, /^(blob|data):/.test(src) ? {} : { cache: 'only-if-cached', mode: 'same-origin' });
  if (!res.ok) throw new Error('not in the cache');
  return res;
}

export const fileInCache = async (src: string): Promise<Blob> => (await fromCache(src)).blob();

async function firstBytes(src: string): Promise<Uint8Array> {
  const res = await fromCache(src);
  const reader = res.body?.getReader();
  let bytes = new Uint8Array();
  while (reader && (bytes.length < HEAD_BYTES || needsAll(bytes))) {
    const { value, done } = await reader.read();
    if (done) return bytes;
    const more = new Uint8Array(bytes.length + value.length);
    more.set(bytes);
    more.set(value, bytes.length);
    bytes = more;
  }
  reader?.cancel().catch(() => undefined);
  return bytes;
}

export const movesInCache = (src: string): Promise<boolean> => firstBytes(src).then(isAnimated, () => true);

export const isKnownStill = (src: string): boolean => known.get(src) === false;

export async function movesAt(src: string, look: () => Promise<boolean | null>): Promise<boolean> {
  const said = known.get(src);
  if (said !== undefined) return said;
  const others = asking.get(src);
  if (others) return (await others) ?? movesAt(src, look);
  const asked = look().finally(() => asking.delete(src));
  asking.set(src, asked);
  const found = await asked;
  if (found === null) return false;
  known.set(src, found);
  const [oldest] = known.keys();
  if (known.size > MOST_KNOWN && oldest !== undefined) known.delete(oldest);
  return found;
}

const asBackground = (src: string) => `background ${src}`;

export const movingBytes = (src: string): Promise<boolean> => firstBytes(src).then(isAnimated);

export const backgroundMoves = (src: string, look: () => Promise<boolean | null>): Promise<boolean> => movesAt(asBackground(src), look);

export const isStillBackground = (src: string): boolean => isKnownStill(asBackground(src));
