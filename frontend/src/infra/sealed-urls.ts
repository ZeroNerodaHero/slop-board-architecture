import { forgetLoaded } from './media-cache.ts';

export type SealedOpen = { state: 'ok'; url: string; sensitive: boolean } | { state: 'bad' | 'removed' };

type Held = { open: Promise<SealedOpen>; got: SealedOpen | null; n: number; drop: ReturnType<typeof setTimeout> | null };

export const SEALED_GRACE_MS = 60_000;

const held = new Map<string, Held>();

export const sealedUrl = (id: string): string | null => {
  const got = held.get(id)?.got;
  return got?.state === 'ok' ? got.url : null;
};

export const sealedOpened = (id: string): SealedOpen | null => held.get(id)?.got ?? null;

export const sealedSensitive = (id: string): boolean => {
  const got = held.get(id)?.got;
  return got?.state === 'ok' && got.sensitive;
};

export const isBlobUrl = (src: string) => src.startsWith('blob:');

function release(h: Held) {
  if (h.got?.state !== 'ok') return;
  URL.revokeObjectURL(h.got.url);
  forgetLoaded(h.got.url);
}

export function holdSealed(id: string, open: () => Promise<SealedOpen>): Promise<SealedOpen> {
  let h = held.get(id);
  if (!h) {
    const fresh: Held = { open: Promise.resolve({ state: 'bad' }), got: null, n: 0, drop: null };
    fresh.open = open()
      .catch((): SealedOpen => ({ state: 'bad' }))
      .then((got) => {
        if (held.get(id) !== fresh) {
          if (got.state === 'ok') URL.revokeObjectURL(got.url);
        } else fresh.got = got;
        return got;
      });
    h = fresh;
    held.set(id, h);
  }
  if (h.drop !== null) {
    clearTimeout(h.drop);
    h.drop = null;
  }
  h.n += 1;
  return h.open;
}

export function forgetSealed() {
  for (const h of held.values()) {
    if (h.drop !== null) clearTimeout(h.drop);
    release(h);
  }
  held.clear();
}

export function dropSealed(id: string) {
  const h = held.get(id);
  if (!h) return;
  h.n -= 1;
  if (h.n > 0) return;
  if (h.drop !== null) clearTimeout(h.drop);
  h.drop = setTimeout(() => {
    h.drop = null;
    if (h.n > 0 || held.get(id) !== h) return;
    held.delete(id);
    release(h);
  }, SEALED_GRACE_MS);
}
