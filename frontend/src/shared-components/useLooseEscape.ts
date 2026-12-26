import { type RefObject, useEffect, useRef } from 'react';

import { shouldIgnore } from '@/infra/save-shortcut';
import { type StackId, stackOrder } from '@/infra/window-stack';

const HELD = { capture: true };
const OVER = 'dialog:modal, [data-drawer-open], [data-sheet-open], [data-emote-sheet]';

export const focusIsLoose = (): boolean => !document.activeElement || document.activeElement === document.body;

export const behindBox = (el: Element): boolean => {
  const box = document.querySelector('#about-block-modal, #about-preview-modal');
  return !!box && !box.contains(el);
};

export function useLooseEscape(ref: RefObject<HTMLElement | null>, id: StackId, onClose: () => void, held?: () => boolean) {
  const close = useRef(onClose);
  const holds = useRef(held);
  useEffect(() => {
    close.current = onClose;
    holds.current = held;
  });
  useEffect(() => {
    let mine = false;
    const look = () => {
      mine = focusIsLoose() && stackOrder().at(-1) === id && !document.querySelector(OVER) && !ref.current?.querySelector('[aria-expanded="true"]') && !holds.current?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!mine || e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', look, HELD);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', look, HELD);
      window.removeEventListener('keydown', onKey);
    };
  }, [ref, id]);
}
