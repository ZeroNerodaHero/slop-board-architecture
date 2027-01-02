import { type RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import { onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { keepLoaded, wasLoaded } from '@/infra/media-cache';
import type { PictureSize } from '@/infra/picture-size';
import { type Copy, copyOf, fills, type Shape, thumbSrc } from '@/infra/thumb';

interface Held {
  whole: string | null;
  src: string | null;
  side: number;
  broken: boolean;
}

export interface SmallCopy {
  src: string | null;
  asking: string | null;
  lost: () => boolean;
}

const NOTHING: Held = { whole: null, src: null, side: 0, broken: false };
const MOST_SHAPES = 500;

interface Learned {
  shape: number;
  original: string | null;
}

const learned = new Map<string, Learned>();
onAccountLeft(() => learned.clear());

function learn(whole: string, width: number, height: number, original: string | null) {
  if (!width || !height) return;
  learned.delete(whole);
  learned.set(whole, { shape: width / height, original });
  const [oldest] = learned.keys();
  if (learned.size > MOST_SHAPES && oldest !== undefined) learned.delete(oldest);
}

function wanted(whole: string, box: PictureSize, dots: number, shape: Shape, hint: Shape): Copy {
  const known = shape ? undefined : learned.get(whole);
  return known?.original ? { src: known.original, side: Infinity, sure: true } : copyOf(whole, box, dots, shape ?? known?.shape ?? null, hint);
}

const dotsNow = () => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);

const listeners = new Set<() => void>();
const never = () => () => undefined;
let screen: MediaQueryList | null = null;

function dotsChanged() {
  hearDots();
  for (const run of listeners) run();
}

function hearDots() {
  screen?.removeEventListener?.('change', dotsChanged);
  screen = listeners.size > 0 && typeof window.matchMedia === 'function' ? window.matchMedia(`(resolution: ${dotsNow()}dppx)`) : null;
  screen?.addEventListener?.('change', dotsChanged);
}

function onDots(run: () => void) {
  listeners.add(run);
  if (!screen) hearDots();
  return () => {
    listeners.delete(run);
    if (listeners.size === 0) hearDots();
  };
}

export function useBox(ref: RefObject<HTMLElement | null>, on = true): PictureSize | null {
  const [box, setBox] = useState<PictureSize | null>(null);
  const watched = useRef<{ el: HTMLElement | null; stop: () => void } | null>(null);
  useLayoutEffect(() => {
    const el = on ? ref.current : null;
    if ((watched.current?.el ?? null) === el) return;
    watched.current?.stop();
    watched.current = null;
    if (!el) return;
    const read = () => {
      const drawn = el.getBoundingClientRect();
      const width = Math.max(el.offsetWidth, drawn.width);
      const height = Math.max(el.offsetHeight, drawn.height);
      if (width > 0) setBox((was) => (was && was[0] === width && was[1] === height ? was : [width, height]));
    };
    read();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    sized?.observe(el);
    watched.current = { el, stop: () => sized?.disconnect() };
  });
  useLayoutEffect(
    () => () => {
      watched.current?.stop();
      watched.current = null;
    },
    []
  );
  return box;
}

export function useSmallCopy(whole: string | null, box: PictureSize | null | undefined, shape: Shape = null, remembers = false, hint: Shape = null): SmallCopy {
  const dots = useSyncExternalStore(box === undefined ? never : onDots, dotsNow, dotsNow);
  const [state, setState] = useState(NOTHING);
  let held = state.whole === whole ? state : { ...NOTHING, whole };
  const wants = whole === null || !box ? null : held.broken ? { src: whole, side: Infinity, sure: true } : wanted(whole, box, dots, shape, hint);
  const waits = held.src !== null && !(remembers && !wasLoaded(held.src));
  if (wants?.sure && wants.side > held.side && !waits) held = { ...held, src: wants.src, side: wants.side };
  if (held !== state && held.src !== null) setState(held);
  const asks = wants && wants.side > held.side ? wants : null;
  const asking = asks?.src ?? null;
  const [width, height] = box ?? [0, 0];
  useEffect(() => {
    if (!asking || !asks || whole === null) return;
    const same = sameAccount();
    const img = new Image();
    const take = (src: string, side: number) => setState((was) => ({ ...(was.whole === whole ? was : NOTHING), whole, src, side }));
    img.decoding = 'async';
    img.onload = () => {
      const short = Math.min(img.naturalWidth, img.naturalHeight);
      const original = !asks.sure && short > 0 && short < asks.side;
      learn(whole, img.naturalWidth, img.naturalHeight, original ? asking : null);
      if (!asks.sure && !original && !fills([img.naturalWidth, img.naturalHeight], [width, height], dots)) return take(whole, Infinity);
      if (remembers && same()) keepLoaded(asking, img);
      take(asking, original ? Infinity : asks.side);
    };
    img.onerror = () => {
      if (!held.src) take(whole, Infinity);
    };
    img.src = asking;
    return () => {
      img.onload = img.onerror = null;
    };
  }, [asking, asks?.sure, width, height, dots, whole]);
  const lost = () => {
    if (whole === null || held.src === null || held.src === whole) return false;
    setState({ whole, src: whole, side: Infinity, broken: true });
    return true;
  };
  return box === undefined ? { src: whole, asking: null, lost: () => false } : { src: held.src, asking, lost };
}

export function useBackdrop(whole: string | null, ref: RefObject<HTMLElement | null>, hint: Shape = null): string | null {
  const copy = useSmallCopy(whole, useBox(ref, whole !== null), null, false, hint);
  useEffect(() => {
    if (!copy.src || copy.src === whole) return;
    const img = new Image();
    img.onerror = () => void copy.lost();
    img.src = copy.src;
    return () => {
      img.onerror = null;
    };
  }, [copy.src]);
  return copy.src;
}

export function loadedCopy(whole: string): string | null {
  return [whole, thumbSrc(whole, 816), thumbSrc(whole, 320)].find(wasLoaded) ?? null;
}
