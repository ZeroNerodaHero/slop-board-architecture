import { useSyncExternalStore } from 'react';

import { forgetLeftPictures } from './left-pictures.ts';

export const MOBILE_QUERY = '(max-width: 767.98px)';

const watchers = new Set<() => void>();
let watched: MediaQueryList | null = null;
let told = false;

const isNarrow = () => window.matchMedia(MOBILE_QUERY).matches;

export const onPhone = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && isNarrow();

const turning = new Set<() => void>();

function tellAll() {
  const was = told;
  told = isNarrow();
  if (told !== was) {
    forgetLeftPictures();
    for (const run of turning) run();
  }
  for (const changed of watchers) changed();
}

function subscribe(changed: () => void): () => void {
  watchers.add(changed);
  if (!watched) {
    watched = window.matchMedia(MOBILE_QUERY);
    told = watched.matches;
    watched.addEventListener('change', tellAll);
    window.addEventListener('resize', tellAll);
  }
  return () => {
    watchers.delete(changed);
    if (watchers.size > 0 || !watched) return;
    watched.removeEventListener('change', tellAll);
    window.removeEventListener('resize', tellAll);
    watched = null;
  };
}

export function beforeTurn(run: () => void): () => void {
  turning.add(run);
  return () => void turning.delete(run);
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (watched ? told : isNarrow()),
    () => false
  );
}

const STILL_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeStill(changed: () => void): () => void {
  const list = window.matchMedia(STILL_QUERY);
  list.addEventListener('change', changed);
  return () => list.removeEventListener('change', changed);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeStill,
    () => window.matchMedia(STILL_QUERY).matches,
    () => false
  );
}

export const TOUCH_CHAT_QUERY = `${MOBILE_QUERY}, (hover: none) and (pointer: coarse)`;

function subscribeTouchChat(changed: () => void): () => void {
  const list = window.matchMedia(TOUCH_CHAT_QUERY);
  list.addEventListener('change', changed);
  return () => list.removeEventListener('change', changed);
}

export function useTouchChat(): boolean {
  return useSyncExternalStore(
    subscribeTouchChat,
    () => window.matchMedia(TOUCH_CHAT_QUERY).matches,
    () => false
  );
}

export const COMPOSER_BOTTOM = 'pb-[max(0.5rem,calc(env(safe-area-inset-bottom)-var(--kbh,0px)))]';

const VIEWPORT = 'fixed inset-x-0 translate-y-[var(--vvt,0px)] overflow-hidden';

export const PHONE_LAYER = `${VIEWPORT} top-0 h-[var(--vvh,100dvh)]`;

export const PHONE_SHELL = `group/phone ${VIEWPORT} [--sticky-top:0px] top-[var(--banner-h,0px)] flex h-[calc(var(--vvh,100dvh)-var(--banner-h,0px))] flex-col bg-background pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]`;
