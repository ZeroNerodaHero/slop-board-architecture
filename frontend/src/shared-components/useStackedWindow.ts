import { type RefObject, useLayoutEffect } from 'react';

import { dropWindow, raiseWindow, type StackId, stackZ, subscribeStack } from '@/infra/window-stack';

function follow(el: HTMLElement, id: StackId): () => void {
  const paint = () => {
    const z = String(stackZ(id));
    if (el.style.zIndex !== z) el.style.zIndex = z;
  };
  const front = () => raiseWindow(id);
  const unsubscribe = subscribeStack(paint);
  el.addEventListener('pointerdown', front, true);
  paint();
  return () => {
    el.removeEventListener('pointerdown', front, true);
    unsubscribe();
    el.style.removeProperty('z-index');
  };
}

export function useStackedWindow(ref: RefObject<HTMLElement | null>, id: StackId, on = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    raiseWindow(id);
    const stop = follow(el, id);
    return () => {
      stop();
      dropWindow(id);
    };
  }, [ref, id, on]);
}

export function useStackPlace(id: StackId, on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    raiseWindow(id);
    return () => dropWindow(id);
  }, [id, on]);
}

export function useStackLayer(ref: RefObject<HTMLElement | null>, id: StackId, on = true) {
  useLayoutEffect(() => {
    if (on && ref.current) return follow(ref.current, id);
  }, [ref, id, on]);
}
