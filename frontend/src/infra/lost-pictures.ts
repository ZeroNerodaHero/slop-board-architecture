import { useEffect, useRef } from 'react';

import { ApiError } from '@/infra/api';
import { askAgain, SLOW_MS } from '@/infra/ask-again';
import { mayRecover, onAccountLeft, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { onEvents } from '@/infra/events';
import { forgetAllLoaded, keepLoaded } from '@/infra/media-cache';
import { store } from '@/infra/store';

interface Reader {
  back: () => void;
  refused: () => void;
  spent?: () => void;
  forAnyone: boolean;
}
interface Lost {
  readers: Set<Reader>;
  tries: number;
  img: HTMLImageElement | null;
}

const TRIES = 8;
const NOT_YET = new Error('the picture did not come');

const lost = new Map<string, Lost>();
let looking: object | null = null;
let startsAnew = true;
let linksOpened = 0;

const due = () => [...lost].filter(([, one]) => !one.img && one.tries < TRIES).sort(([, a], [, b]) => a.tries - b.tries);
const asks = askAgain(
  () => void look(),
  () => viewerSure() && due().length > 0,
  Infinity,
  0,
  giveBack
);

function giveBack() {
  for (const one of lost.values()) one.tries = Math.min(one.tries, TRIES - 1);
}

function rest() {
  if (lost.size > 0) return;
  looking = null;
  startsAnew = true;
  asks.stop();
}

function letGo(one: Lost): HTMLImageElement | null {
  const { img } = one;
  one.img = null;
  if (img) img.onload = img.onerror = null;
  return img;
}

function drop(src: string, one: Lost) {
  lost.delete(src);
  letGo(one)?.removeAttribute('src');
  rest();
}

function load(src: string, one: Lost) {
  const img = new Image();
  one.img = img;
  img.decoding = 'async';
  img.onload = () => {
    letGo(one);
    lost.delete(src);
    keepLoaded(src, img);
    for (const reader of one.readers) reader.back();
    rest();
  };
  img.onerror = () => {
    letGo(one);
    missed(src, one);
  };
  img.src = src;
}

function countMiss(one: Lost) {
  one.tries += 1;
  if (one.tries === TRIES) for (const reader of one.readers) reader.spent?.();
}

function missed(src: string, one: Lost) {
  if (lost.get(src) !== one) return;
  countMiss(one);
  if (!looking && !asks.waiting()) asks.missed(NOT_YET);
}

async function isThere(src: string): Promise<boolean> {
  const res = await fetch(src, { method: 'HEAD', credentials: 'same-origin', signal: AbortSignal.timeout(SLOW_MS) });
  if (res.ok) return true;
  const err = new ApiError('no picture', res.status, { retry_after: res.headers.get('retry-after') });
  if (mayRecover(err)) throw err;
  return false;
}

async function visit([src, one]: [string, Lost]) {
  const there = await isThere(src);
  if (lost.get(src) !== one || one.img) return;
  if (!there) {
    lost.delete(src);
    for (const reader of one.readers) reader.refused();
    rest();
  } else if (viewerSure()) load(src, one);
}

async function look() {
  const [first, ...others] = due();
  if (!first) return;
  const mine = (looking = {});
  const link = linksOpened;
  let why: unknown = NOT_YET;
  startsAnew = false;
  asks.asking();
  try {
    await visit(first);
    if (looking !== mine) return;
    startsAnew = true;
    for (const other of viewerSure() ? others : []) {
      const [src, one] = other;
      if (lost.get(src) !== one) continue;
      if (one.tries === 0) load(src, one);
      else visit(other).catch(() => missed(src, one));
    }
  } catch (err) {
    if (looking !== mine) return;
    countMiss(first[1]);
    why = err;
  }
  looking = null;
  asks.missed(why);
  if (link !== linksOpened) asks.returned();
}

export function waitForPicture(src: string, reader: Reader): () => void {
  if (!src.startsWith('/api/')) return () => undefined;
  const one = lost.get(src) ?? { readers: new Set(), tries: 0, img: null };
  lost.set(src, one);
  one.readers.add(reader);
  if (!looking && (startsAnew || !asks.waiting())) {
    asks.stop();
    asks.missed(NOT_YET);
    startsAnew = false;
  } else asks.returned();
  return () => {
    one.readers.delete(reader);
    if (one.readers.size === 0 && lost.get(src) === one) drop(src, one);
  };
}

onAccountLeft(forgetAllLoaded);
onAccountLeft(() => {
  for (const [src, one] of lost) {
    for (const reader of one.readers) if (!reader.forAnyone) one.readers.delete(reader);
    if (one.readers.size === 0) drop(src, one);
  }
  giveBack();
  asks.returned();
});
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) asks.returned();
});
onEvents((event) => {
  if (event.type !== 'link' || event.phase !== 'open') return;
  linksOpened += 1;
  giveBack();
  asks.returned();
});

export function usePictureBack(src: string | null, back: () => void, refused?: () => void, forAnyone = false) {
  const reader = useRef({ back, refused });
  useEffect(() => {
    reader.current = { back, refused };
  });
  useEffect(
    () => (src ? waitForPicture(src, { back: () => reader.current.back(), refused: () => reader.current.refused?.(), forAnyone }) : undefined),
    [src, forAnyone]
  );
}
