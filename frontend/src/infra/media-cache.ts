const LIMIT = 400;

const held = new Map<string, HTMLImageElement>();

export function wasLoaded(src: string): boolean {
  return held.has(src);
}

export function keepLoaded(src: string, loaded?: HTMLImageElement) {
  if (typeof Image === 'undefined') return;
  const had = held.get(src);
  held.delete(src);
  if (had) {
    held.set(src, had);
    return;
  }
  const img = loaded ?? new Image();
  if (!loaded) {
    img.decoding = 'async';
    img.src = src;
  }
  held.set(src, img);
  while (held.size > LIMIT) {
    const oldest = held.keys().next().value;
    if (oldest === undefined) break;
    held.delete(oldest);
  }
}

export function forgetLoaded(src: string) {
  held.delete(src);
}

export function forgetAllLoaded() {
  held.clear();
}
