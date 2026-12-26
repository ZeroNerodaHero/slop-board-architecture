import { type RefObject, useEffect, useRef } from 'react';

import { shouldIgnore } from '@/infra/save-shortcut';
import { type StackId, stackOrder } from '@/infra/window-stack';

const HELD = { capture: true };
const OVER = 'dialog:modal, [data-drawer-open], [data-sheet-open], [data-emote-sheet]';

export const focusIsLoose = (): boolean => !document.activeElement || document.activeElement === document.body;

export function useLooseEscape(ref: RefObject<HTMLElement | null>, id: StackId, onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    let mine = false;
    const look = () => {
      mine = focusIsLoose() && stackOrder().at(-1) === id && !document.querySelector(OVER) && !ref.current?.querySelector('[aria-expanded="true"]');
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
